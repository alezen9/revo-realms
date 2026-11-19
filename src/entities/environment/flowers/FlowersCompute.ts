import {
  atomicAdd,
  atomicStore,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  mix,
  Return,
  step,
  texture,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, StorageArrayElementNode } from "three/webgpu";
import { assets, wind } from "../../../systems";
import {
  packUnit,
  packUnits,
  unpackUnit,
  unpackUnits,
} from "../../../shaders/packing";
import { computeMapUvByPosition } from "../../../shaders/mapping";
import { sampleTerrainHeight } from "../terrain";
import { computeGust } from "../wind";
import { wrapEnvironmentOffset } from "../placement";
import { isEnvironmentSphereVisible } from "../culling";
import { config, uniforms } from "./flowersConfig";
import {
  shedPetalFromFlower,
  type FlowersPetalsCompute,
  type PetalBuffer,
} from "./FlowersPetalsCompute";

const {
  COUNT,
  SPECIES_COUNT,
  FLOWERS_PER_SIDE,
  SPACING,
  TILE_HALF_SIZE,
  TILE_SIZE,
  WORKGROUP_SIZE,
} = config;

const MAX_FLOWER_RADIUS = 0.8;
const MAX_AMBIENT_SWAY_FACTOR = 1.42;
const MAX_DIRECTIONAL_SWAY_FACTOR = 1.21;

type FlowerData = Node<"vec4">;
type FlowerBuffer = ReturnType<typeof createFlowerBuffer>;
type IndexBuffer = ReturnType<typeof createIndexBuffer>;
type GustBuffer = ReturnType<typeof createGustBuffer>;
type Counter = StorageArrayElementNode<"uint">;

const createFlowerBuffer = () => instancedArray(COUNT, "vec4");
const createIndexBuffer = () => instancedArray(COUNT, "uint");
const createGustBuffer = () => instancedArray(COUNT, "float");

export const getYOffset = Fn<[data: FlowerData], Node<"float">>(([data]) =>
  unpackUnits(
    data.z,
    0,
    12,
    Math.floor(assets.resources.heightmap.userData.min),
    Math.ceil(assets.resources.heightmap.userData.max),
  ),
);

export const getGrassScale = Fn<[data: FlowerData], Node<"float">>(([data]) =>
  unpackUnit(data.z, 13, 6),
);

export const getSpecies = Fn<[data: FlowerData], Node<"float">>(([data]) =>
  unpackUnits(data.z, 19, 2, 0, SPECIES_COUNT - 1),
);

export const getNoise = Fn<[data: FlowerData], Node<"vec4">>(([data]) =>
  vec4(
    unpackUnit(data.w, 0, 6),
    unpackUnit(data.w, 6, 6),
    unpackUnit(data.w, 12, 6),
    unpackUnit(data.w, 18, 6),
  ),
);

const setYOffset = Fn<[data: FlowerData, value: Node<"float">], FlowerData>(
  ([data, value]) => {
    data.z = packUnits(
      data.z,
      0,
      12,
      value,
      Math.floor(assets.resources.heightmap.userData.min),
      Math.ceil(assets.resources.heightmap.userData.max),
    );
    return data;
  },
);

const setGrassScale = Fn<[data: FlowerData, value: Node<"float">], FlowerData>(
  ([data, value]) => {
    data.z = packUnit(data.z, 13, 6, value);
    return data;
  },
);

const setSpecies = Fn<[data: FlowerData, value: Node<"float">], FlowerData>(
  ([data, value]) => {
    data.z = packUnits(data.z, 19, 2, value, 0, SPECIES_COUNT - 1);
    return data;
  },
);

const setNoise = Fn<[data: FlowerData, value: Node<"vec4">], FlowerData>(
  ([data, value]) => {
    data.w = packUnit(data.w, 0, 6, value.x);
    data.w = packUnit(data.w, 6, 6, value.y);
    data.w = packUnit(data.w, 12, 6, value.z);
    data.w = packUnit(data.w, 18, 6, value.a);
    return data;
  },
);

const initFlowers = Fn<[flowers: FlowerBuffer], void>(([flowers]) => {
  const data = flowers.element(instanceIndex);

  const row = floor(float(instanceIndex).div(FLOWERS_PER_SIDE));
  const col = float(instanceIndex).mod(FLOWERS_PER_SIDE);

  const randX = hash(instanceIndex.add(4321));
  const randZ = hash(instanceIndex.add(1234));
  const offsetX = col
    .mul(SPACING)
    .sub(TILE_HALF_SIZE)
    .add(randX.mul(SPACING * 0.5));
  const offsetZ = row
    .mul(SPACING)
    .sub(TILE_HALF_SIZE)
    .add(randZ.mul(SPACING * 0.5));

  const tileUv = vec3(offsetX, 0, offsetZ)
    .xz.add(TILE_HALF_SIZE)
    .div(TILE_SIZE)
    .abs();

  const noise = texture(assets.resources.noiseAtlas, tileUv);
  data.assign(setNoise(data, noise));
  const noiseX = noise.r.mul(99.37);
  const noiseZ = noise.g.mul(49.71);

  data.x = offsetX.add(noiseX);
  data.y = offsetZ.add(noiseZ);
});

const updateFlowers = Fn<
  [
    flowers: FlowerBuffer,
    visibleIndices: IndexBuffer,
    visibleGusts: GustBuffer,
    visibleCount: Counter,
    petals: PetalBuffer,
    petalMotions: PetalBuffer,
    shedCount: Counter,
  ],
  void
>(
  ([
    flowers,
    visibleIndices,
    visibleGusts,
    visibleCount,
    petals,
    petalMotions,
    shedCount,
  ]) => {
    const data = flowers.element(instanceIndex);
    const offset = wrapEnvironmentOffset(
      vec2(data.x, data.y),
      uniforms.uPlayerDeltaXZ,
      float(TILE_SIZE),
    );
    const wrappedOffset = vec3(offset.x, 0, offset.y);

    data.x = wrappedOffset.x;
    data.y = wrappedOffset.z;

    const worldPos = wrappedOffset.add(uniforms.uPlayerPosition);
    const mapUv = computeMapUvByPosition(worldPos.xz);
    const yOffset = sampleTerrainHeight(
      texture(assets.resources.heightmap),
      mapUv,
    );
    const masks = texture(assets.resources.terrainMasks, mapUv);
    const grassScale = masks.g
      .sub(0.5)
      .div(1 - 0.5)
      .clamp();
    const heightRoll = hash(instanceIndex.add(9234));
    const bobRoll = hash(instanceIndex.add(33.87));
    const growthBound = grassScale.add(1 / 126).min(1);
    const flowerRadius = mix(uniforms.uMinScale, uniforms.uMaxScale, heightRoll)
      .mul(growthBound)
      .mul(MAX_FLOWER_RADIUS);
    const baseHeight = heightRoll
      .add(bobRoll)
      .add(0.25)
      .clamp()
      .mul(growthBound);
    const maxBob = bobRoll
      .mul(0.28)
      .add(uniforms.uWindVerticalBobStrength.mul(growthBound));
    const halfHeight = baseHeight.add(maxBob).add(flowerRadius).mul(0.5);
    const center = vec3(worldPos.x, yOffset.add(halfHeight), worldPos.z);
    const maxSway = uniforms.uWindAmbientStrength
      .mul(MAX_AMBIENT_SWAY_FACTOR)
      .add(
        uniforms.uWindDirectionalStrength
          .mul(wind.uIntensityDirectional)
          .mul(MAX_DIRECTIONAL_SWAY_FACTOR),
      )
      .mul(growthBound);
    const boundsRadius = halfHeight.add(flowerRadius).add(maxSway);
    const isVisible = isEnvironmentSphereVisible(center, boundsRadius);

    If(isVisible.equal(0), () => {
      Return();
    });

    data.assign(setYOffset(data, yOffset));

    const grassVisibility = step(0.05, grassScale);
    const fields = texture(assets.resources.terrainFields, mapUv);
    const whiteShare = fields.r;
    const yellowShare = whiteShare.add(fields.g);
    const lilacShare = yellowShare.add(fields.b);
    const bloomShare = lilacShare.add(fields.a);
    const bloomRoll = hash(instanceIndex.add(7919));
    const isBlooming = step(bloomRoll, bloomShare);
    const isDrawn = grassVisibility.mul(isBlooming);
    data.assign(setGrassScale(data, grassScale));

    const speciesIndex = step(whiteShare, bloomRoll)
      .add(step(yellowShare, bloomRoll))
      .add(step(lilacShare, bloomRoll));
    data.assign(setSpecies(data, speciesIndex));

    If(isDrawn.equal(0), () => {
      Return();
    });

    const drawIndex = atomicAdd(visibleCount, 1);
    visibleIndices.element(drawIndex).assign(instanceIndex);
    visibleGusts.element(drawIndex).assign(computeGust(worldPos.xz).clamp());
    shedPetalFromFlower(petals, petalMotions, shedCount, {
      flowerIndex: instanceIndex,
      playerOffset: wrappedOffset,
      playerPosition: uniforms.uPlayerPosition,
      terrainHeight: yOffset,
      grassScale,
      species: speciesIndex,
    });
  },
);

const resetVisibleCount = Fn<[visibleCount: Counter], void>(
  ([visibleCount]) => {
    atomicStore(visibleCount, 0);
  },
);

export class FlowersCompute {
  // x -> offsetX (0 unused)
  // y -> offsetZ (0 unused)
  // z -> 0/12 offsetY - 13/6 grass scale - 19/2 species
  // w -> noise (0 unused - also not used currently)
  readonly flowers = createFlowerBuffer();
  readonly visibleFlowerIndices = createIndexBuffer();
  readonly visibleFlowerGusts = createGustBuffer();
  readonly computeInit;
  readonly computeUpdate;
  readonly computeResetInstanceCount;

  constructor(visibleCount: Counter, petalsCompute: FlowersPetalsCompute) {
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = initFlowers(this.flowers).compute(COUNT, workgroup);
    this.computeUpdate = updateFlowers(
      this.flowers,
      this.visibleFlowerIndices,
      this.visibleFlowerGusts,
      visibleCount,
      petalsCompute.petals,
      petalsCompute.motions,
      petalsCompute.shedCounter.element(0),
    ).compute(COUNT, workgroup);
    this.computeUpdate.name = "Flowers";
    this.computeResetInstanceCount = resetVisibleCount(visibleCount).compute(
      1,
      [1],
    );
  }
}
