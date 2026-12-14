import { ComputeTasks } from "../../../engine/render/compute/ComputeTask";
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
  mod,
  Return,
  step,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  Color,
  type Node,
  type StorageArrayElementNode,
  Vector2,
  Vector3,
} from "three/webgpu";

import {
  packUnit,
  packUnits,
  unpackUnit,
  unpackUnits,
} from "../../../engine/render/shaderLibrary/packing";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../../terrain/heightfield";
import type { FlowersPetalsCompute } from "./FlowersPetalsCompute";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { computeGust } from "../../Wind";
import { guidingWind } from "../../guidingWind/GuidingWind";
import { computeSphereFrustumVisibility } from "../../../engine/render/shaderLibrary/frustum";

const TILE_SIZE = 150;
const TILE_HALF_SIZE = TILE_SIZE / 2;
const FLOWERS_PER_SIDE = 256;
export const COUNT = FLOWERS_PER_SIDE * FLOWERS_PER_SIDE;
const SPACING = TILE_SIZE / FLOWERS_PER_SIDE;
const WORKGROUP_SIZE = 64;
const SPECIES_COUNT = 4;
const CULL_PADDING = 0.5;

const MAX_FLOWER_RADIUS = 0.8;
const MAX_AMBIENT_SWAY_FACTOR = 1.42;
const MAX_DIRECTIONAL_SWAY_FACTOR = 1.21;

export const flowerUniforms = {
  uPlayerDeltaXZ: uniform(new Vector2(0, 0)),
  uPlayerPosition: uniform(new Vector3(0, 0, 0)),
  uColor1: uniform(new Color(0.92, 0.9, 0.84).convertSRGBToLinear()),
  uColor2: uniform(new Color(0.96, 0.7, 0.06).convertSRGBToLinear()),
  uColor3: uniform(new Color(0.58, 0.36, 0.86).convertSRGBToLinear()),
  uColor4: uniform(new Color(0.35, 0.05, 0.07).convertSRGBToLinear()),
  uBrightness: uniform(1.75),
  uWindAmbientStrength: uniform(0.2),
  uWindDirectionalStrength: uniform(0.45),
  uWindSwaySpeed: uniform(0.9),
  uWindVerticalBobStrength: uniform(0.02),
  uMinScale: uniform(0.2),
  uMaxScale: uniform(0.325),
};

export class FlowersCompute extends ComputeTasks {
  readonly initNodes;
  readonly updateNodes;
  readonly heightRange;
  // x -> offset x
  // y -> offset z
  // z -> packed offset y, grass scale and species
  // w -> packed noise
  readonly data1 = instancedArray(COUNT, "vec4");
  // visible flower index
  readonly data2 = instancedArray(COUNT, "uint");
  // visible flower gust
  readonly data3 = instancedArray(COUNT, "float");
  private readonly noise = texture(assets.resources.noise);
  private readonly visibleCount: StorageArrayElementNode<"uint">;
  private readonly petalsCompute: FlowersPetalsCompute;

  constructor(
    visibleCount: StorageArrayElementNode<"uint">,
    petalsCompute: FlowersPetalsCompute,
  ) {
    super("Flowers");
    this.heightRange = vec2(
      Math.floor(assets.resources.heightfield.minHeight),
      Math.ceil(assets.resources.heightfield.maxHeight),
    );

    this.visibleCount = visibleCount;
    this.petalsCompute = petalsCompute;
    const workgroup = [WORKGROUP_SIZE];
    this.initNodes = [this.initFlowers().compute(COUNT, workgroup)];
    this.updateNodes = [
      this.resetVisibleCount().compute(1, [1]),
      this.updateFlowers().compute(COUNT, workgroup),
    ];
  }

  private initFlowers = Fn(() => {
    const data = this.data1.element(instanceIndex);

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

    const noise = this.noise.sample(tileUv);
    data.assign(setNoise(data, noise));
    const noiseX = noise.r.mul(99.37);
    const noiseZ = noise.g.mul(49.71);

    data.x = offsetX.add(noiseX);
    data.y = offsetZ.add(noiseZ);
  });

  private updateFlowers = Fn(() => {
    const data = this.data1.element(instanceIndex);
    const offset = wrapOffset(
      vec2(data.x, data.y),
      flowerUniforms.uPlayerDeltaXZ,
      float(TILE_SIZE),
    );
    const wrappedOffset = vec3(offset.x, 0, offset.y);

    data.x = wrappedOffset.x;
    data.y = wrappedOffset.z;

    const worldPos = wrappedOffset.add(flowerUniforms.uPlayerPosition);
    const mapUv = computeMapUvByPosition(worldPos.xz);
    const yOffset = sampleTerrainHeight(
      worldPos.xz,
      texture(assets.resources.heightfield.texture),
    );
    const masks = texture(assets.resources.terrainMasks, mapUv);
    const grassScale = masks.g
      .sub(0.5)
      .div(1 - 0.5)
      .clamp();
    const heightRoll = hash(instanceIndex.add(9234));
    const bobRoll = hash(instanceIndex.add(33.87));
    const growthBound = grassScale.add(1 / 126).min(1);
    const flowerRadius = mix(
      flowerUniforms.uMinScale,
      flowerUniforms.uMaxScale,
      heightRoll,
    )
      .mul(growthBound)
      .mul(MAX_FLOWER_RADIUS);
    const baseHeight = heightRoll
      .add(bobRoll)
      .add(0.25)
      .clamp()
      .mul(growthBound);
    const maxBob = bobRoll
      .mul(0.28)
      .add(flowerUniforms.uWindVerticalBobStrength.mul(growthBound));
    const halfHeight = baseHeight.add(maxBob).add(flowerRadius).mul(0.5);
    const center = vec3(worldPos.x, yOffset.add(halfHeight), worldPos.z);
    const maxSway = flowerUniforms.uWindAmbientStrength
      .mul(MAX_AMBIENT_SWAY_FACTOR)
      .add(
        flowerUniforms.uWindDirectionalStrength
          .mul(guidingWind.uIntensityDirectional)
          .mul(MAX_DIRECTIONAL_SWAY_FACTOR),
      )
      .mul(growthBound);
    const boundsRadius = halfHeight.add(flowerRadius).add(maxSway);
    const isVisible = computeSphereFrustumVisibility(
      center,
      boundsRadius.add(CULL_PADDING),
      stage.uMainCameraFrustumPlanes,
    );

    If(isVisible.equal(0), () => {
      Return();
    });

    data.assign(setYOffset(data, yOffset, this.heightRange));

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

    const drawIndex = atomicAdd(this.visibleCount, 1);
    this.data2.element(drawIndex).assign(instanceIndex);
    const gust = computeGust(worldPos.xz, this.noise);
    this.data3.element(drawIndex).assign(gust.clamp());
    this.petalsCompute.shedFromFlower({
      flowerIndex: instanceIndex,
      playerOffset: wrappedOffset,
      playerPosition: flowerUniforms.uPlayerPosition,
      terrainHeight: yOffset,
      grassScale,
      species: speciesIndex,
    });
  });

  private resetVisibleCount = Fn(() => {
    atomicStore(this.visibleCount, 0);
  });
}

type FlowerData = Node<"vec4">;

export const getYOffset = Fn<
  [data: FlowerData, range: Node<"vec2">],
  Node<"float">
>(([data, range]) => unpackUnits(data.z, 0, 12, range.x, range.y));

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

const setYOffset = Fn<
  [data: FlowerData, value: Node<"float">, range: Node<"vec2">],
  FlowerData
>(([data, value, range]) => {
  data.z = packUnits(data.z, 0, 12, value, range.x, range.y);
  return data;
});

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

const wrapOffset = Fn<
  [offset: Node<"vec2">, delta: Node<"vec2">, tileSize: Node<"float">],
  Node<"vec2">
>(([offset, delta, tileSize]) => {
  const halfSize = tileSize.mul(0.5);
  return mod(offset.sub(delta).add(halfSize), tileSize).sub(halfSize);
});
