import {
  atomicAdd,
  atomicStore,
  cos,
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  min,
  max,
  mix,
  PI2,
  sin,
  smoothstep,
  step,
  texture,
  uint,
  vec2,
  vec3,
} from "three/tsl";
import type { StorageArrayElementNode } from "three/webgpu";
import { assets, wind } from "../../../systems";
import { computeMapUvByPosition } from "../../../shaders/mapping";
import { sampleTerrainHeight } from "../terrain";
import { computeGust } from "../wind";
import { wrapEnvironmentOffset } from "../placement";
import { isEnvironmentSphereVisible } from "../culling";
import { gameDeltaTime } from "../../../systems/time/gameTime";
import { config, uniforms } from "./pampasConfig";
import {
  flushBirdsFromClump,
  type BirdBuffer,
  type NestBuffer,
  type PampasBirdsCompute,
} from "./PampasBirdsCompute";

const {
  COUNT,
  PLANTS_PER_CLUMP,
  CLUMPS_PER_SIDE,
  CLUMP_SPACING,
  TILE_HALF_SIZE,
  CLUMP_RADIUS,
  TILE_SIZE,
  PLAYER_PUSH_RADIUS,
  PLANT_HEIGHT,
  RECOVERY_RATE,
  PRESS_RATE,
  MIN_CLUMP_FULLNESS,
  WORKGROUP_SIZE,
  MIN_HEIGHT,
  MAX_HEIGHT,
  MIN_THICKNESS,
  MAX_THICKNESS,
} = config;

const MAX_AMBIENT_SWAY_FACTOR = 1.3;
const MAX_GUST_LEAN_FACTOR = 1.25;
const MAX_PLAYER_PUSH_FACTOR = 1.5;
const MAX_FLUTTER_FACTOR = 1.5;

type PlantBuffer = ReturnType<typeof createPlantBuffer>;
type BendBuffer = ReturnType<typeof createBendBuffer>;
type IndexBuffer = ReturnType<typeof createIndexBuffer>;
type Counter = StorageArrayElementNode<"uint">;

const createPlantBuffer = () => instancedArray(COUNT, "vec4");
const createBendBuffer = () => instancedArray(COUNT, "vec2");
const createIndexBuffer = () => instancedArray(COUNT, "uint");

const getClumpIndex = () => instanceIndex.div(PLANTS_PER_CLUMP);

const initPlants = Fn<[plants: PlantBuffer], void>(([plants]) => {
  const plant = plants.element(instanceIndex);

  const clumpIndex = getClumpIndex();
  const row = floor(float(clumpIndex).div(CLUMPS_PER_SIDE));
  const column = float(clumpIndex).mod(CLUMPS_PER_SIDE);
  const clumpJitter = vec2(
    hash(clumpIndex.add(4321)),
    hash(clumpIndex.add(1234)),
  );
  const clumpCenter = vec2(column, row)
    .add(clumpJitter)
    .mul(CLUMP_SPACING)
    .sub(TILE_HALF_SIZE);

  const angle = hash(instanceIndex.add(577)).mul(PI2);
  const radius = hash(instanceIndex.add(9241)).sqrt().mul(CLUMP_RADIUS);

  plant.x = clumpCenter.x.add(cos(angle).mul(radius));
  plant.y = clumpCenter.y.add(sin(angle).mul(radius));
});

const updatePlants = Fn<
  [
    plants: PlantBuffer,
    bends: BendBuffer,
    visibleIndices: IndexBuffer,
    visibleCount: Counter,
    birds: BirdBuffer,
    birdHeadings: BirdBuffer,
    birdNests: NestBuffer,
    flushCount: Counter,
  ],
  void
>((nodes) => {
  const [plants, bends, visibleIndices, visibleCount, ...birdNodes] = nodes;
  const [birds, birdHeadings, birdNests, flushCount] = birdNodes;
  const plant = plants.element(instanceIndex);

  const offset = wrapEnvironmentOffset(
    vec2(plant.x, plant.y),
    uniforms.uPlayerDeltaXZ,
    float(TILE_SIZE),
  );
  plant.x = offset.x;
  plant.y = offset.y;

  const playerDistance = offset.length();
  const playerHeight = uniforms.uPlayerPosition.y.sub(plant.z);
  const press = smoothstep(PLAYER_PUSH_RADIUS, 0, playerDistance).mul(
    smoothstep(PLANT_HEIGHT, 1, playerHeight),
  );
  const pressedBend = offset.div(playerDistance.max(0.01)).mul(press);
  const bend = bends.element(instanceIndex);
  const isBendingFurther = step(bend.length(), press);
  const bendRate = mix(RECOVERY_RATE, PRESS_RATE, isBendingFurther);
  bend.assign(mix(bend, pressedBend, min(bendRate.mul(gameDeltaTime), 1)));

  const worldPos = vec3(offset.x, 0, offset.y).add(uniforms.uPlayerPosition);
  const mapUv = computeMapUvByPosition(worldPos.xz);
  const terrainHeight = sampleTerrainHeight(
    texture(assets.resources.heightmap),
    mapUv,
  );
  const growth = texture(assets.resources.terrainMasks, mapUv).r;
  const height = mix(
    MIN_HEIGHT,
    MAX_HEIGHT,
    hash(instanceIndex.add(9234)).mul(growth),
  );
  const thickness = mix(
    MIN_THICKNESS,
    MAX_THICKNESS,
    hash(instanceIndex.add(4177)),
  );
  const center = vec3(
    worldPos.x,
    terrainHeight.add(uniforms.uModelCenterY.mul(height)),
    worldPos.z,
  );
  const windMotion = uniforms.uAmbientSway
    .mul(MAX_AMBIENT_SWAY_FACTOR)
    .add(
      uniforms.uGustLean
        .mul(wind.uIntensityDirectional)
        .mul(MAX_GUST_LEAN_FACTOR),
    );
  const playerMotion = uniforms.uPlayerPush.mul(MAX_PLAYER_PUSH_FACTOR);
  const flutterMotion = uniforms.uFlutter
    .mul(wind.uIntensityDirectional.add(1))
    .mul(MAX_FLUTTER_FACTOR);
  const maxMotion = windMotion
    .add(playerMotion)
    .add(flutterMotion)
    .mul(uniforms.uModelBendFactor)
    .mul(max(height, thickness));
  const boundsRadius = uniforms.uModelHalfHeight
    .mul(height)
    .add(uniforms.uModelRadiusXZ.mul(thickness))
    .add(maxMotion);
  const isVisible = isEnvironmentSphereVisible(center, boundsRadius);

  If(isVisible.greaterThan(0), () => {
    plant.z = terrainHeight;

    plant.w = growth;

    const clumpIndex = getClumpIndex();
    const clumpChance = hash(clumpIndex.add(7919));
    const isClumpGrowing = step(clumpChance, growth.mul(uniforms.uDensity));
    const clumpFullness = mix(MIN_CLUMP_FULLNESS, 1, hash(clumpIndex.add(331)));
    const isInClump = step(hash(instanceIndex.add(613)), clumpFullness);
    const isGrowing = isClumpGrowing.mul(isInClump);
    const isFirstPlantInClump = instanceIndex.mod(PLANTS_PER_CLUMP).equal(0);

    flushBirdsFromClump(birds, birdHeadings, birdNests, flushCount, {
      clumpIndex,
      isClumpKeeper: isFirstPlantInClump.and(isClumpGrowing.greaterThan(0)),
      playerOffset: offset,
      playerPosition: uniforms.uPlayerPosition,
      terrainHeight: plant.z,
      plantHeight: PLANT_HEIGHT,
    });

    If(isGrowing.greaterThan(0), () => {
      const drawIndex = atomicAdd(visibleCount, 1);
      const gust = uint(computeGust(worldPos.xz).clamp().mul(65535));
      visibleIndices
        .element(drawIndex)
        .assign(instanceIndex.bitOr(gust.shiftLeft(16)));
    });
  });
});

const resetVisibleCount = Fn<[visibleCount: Counter], void>(
  ([visibleCount]) => {
    atomicStore(visibleCount, 0);
  },
);

export class PampasCompute {
  // x -> offsetX, y -> offsetZ, z -> terrain height, w -> growth
  readonly plants = createPlantBuffer();
  readonly bends = createBendBuffer();
  readonly visiblePlantIndices = createIndexBuffer();
  readonly computeInit;
  readonly computeUpdate;
  readonly computeResetInstanceCount;

  constructor(visibleCount: Counter, birdsCompute: PampasBirdsCompute) {
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = initPlants(this.plants).compute(COUNT, workgroup);
    this.computeUpdate = updatePlants(
      this.plants,
      this.bends,
      this.visiblePlantIndices,
      visibleCount,
      birdsCompute.birds,
      birdsCompute.headings,
      birdsCompute.nests,
      birdsCompute.flushCounter.element(0),
    ).compute(COUNT, workgroup);
    this.computeUpdate.name = "Pampas";
    this.computeResetInstanceCount = resetVisibleCount(visibleCount).compute(
      1,
      [1],
    );
  }
}
