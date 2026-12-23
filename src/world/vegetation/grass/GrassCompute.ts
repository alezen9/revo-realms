import { Vector2 } from "three";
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
  int,
  inverseSqrt,
  mix,
  remapClamp,
  Return,
  sin,
  smoothstep,
  step,
  storage,
  texture,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { IndirectStorageBufferAttribute, type Node } from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { uGameTimeInSeconds } from "../../../engine/loop/gameTime";
import { ComputeTasks } from "../../../engine/render/compute/ComputeTask";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { computeSphereFrustumVisibility } from "../../../engine/render/shaderLibrary/frustum";
import { stage } from "../../../engine/render/Stage";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../../terrain/heightfield";
import { weatherSystem } from "../../weather/WeatherSystem";
import {
  computeGrassColor,
  GRASS_NOISE_TILE_IN_METERS,
  GRASS_STARTS_AT_MASK,
} from "./grassColor";
import { trail } from "./Trail";

// a base carpet that grows everywhere, and extra blades that fill it up near the camera
const BASE_BLADES_PER_SIDE = 512;
const BASE_SPACING_IN_METERS = 0.27;
const BASE_FADE_IN_METERS = [80, 115] as const;
const EXTRA_BLADES_PER_SIDE = 576;
const EXTRA_SPACING_IN_METERS = 0.13;
const EXTRA_FADE_IN_METERS = [28, 60] as const;
// the grid reaches further ahead of the camera than behind it
const GRID_AHEAD_SHARE = 0.4;

const HILL_STEP_IN_METERS = 1;
const HILL_NOISE_LEVEL = 3;
const SWAY_RATES = [1.35, 2.15] as const;
const SWAY_RATE_SPREAD = [0.8, 1.2] as const;
const WIDENING_IN_METERS = [35, 75] as const;
// below the first a blade is gone, above the second it is fully there
const VISIBLE_PIXELS = [4, 18] as const;
const THIN_OUT_SPEED = 6;

export const LOD_SEGMENTS = [7, 4, 2];
export const BLADES_PER_LOD = 131072;
export const DRAW_ARGUMENTS_PER_LOD = 5;
export const INSTANCE_COUNT_INDEX = 1;

export const grassUniforms = {
  uShortestBlade: uniform(0.55),
  uTallestBlade: uniform(4.6),
  uBladeWidth: uniform(0.065),
  uWidthVariation: uniform(0.5),
  uFarWidthGain: uniform(4),
  uScatterInCells: uniform(3),

  uLeanPerWind: uniform(0.0067),
  uStrongestLean: uniform(0.85),
  uCalmSway: uniform(0.6),
  uWindySway: uniform(0.2),
  uSwaySpeed: uniform(1),
  uPressedHeight: uniform(0.15),

  uSevenSegmentsFromPixels: uniform(110),
  uFourSegmentsFromPixels: uniform(45),
};

export class GrassCompute extends ComputeTasks {
  readonly uViewDirectionXZ = uniform(new Vector2());
  readonly uPixelsPerRadian = uniform(1);
  private readonly bladeCapacity = LOD_SEGMENTS.length * BLADES_PER_LOD;
  // x -> root x
  // y -> root y
  // z -> root z
  // w -> blade length
  readonly data1 = instancedArray(this.bladeCapacity, "vec4");
  // x -> lean x in meters
  // y -> lean z in meters
  // z -> blade width
  // w -> height share
  readonly data2 = instancedArray(this.bladeCapacity, "vec4");
  // x -> red
  // y -> green
  // z -> blue
  // w -> sun transmission
  readonly data3 = instancedArray(this.bladeCapacity, "vec4");
  // x -> slope x
  // y -> slope z
  // z -> tilt seed
  // w -> curve seed
  readonly data4 = instancedArray(this.bladeCapacity, "vec4");
  // 0 -> index count
  // 1 -> instance count
  // 2 -> first index
  // 3 -> base vertex
  // 4 -> first instance
  readonly drawArguments = new IndirectStorageBufferAttribute(
    new Uint32Array(LOD_SEGMENTS.length * DRAW_ARGUMENTS_PER_LOD),
    1,
  );
  private readonly data5 = storage(
    this.drawArguments,
    "uint",
    this.drawArguments.count,
  ).toAtomic();
  readonly updateNodes;

  constructor() {
    super("Grass");
    const baseBlades = this.placeBlades(
      uint(BASE_BLADES_PER_SIDE),
      float(BASE_SPACING_IN_METERS),
      vec2(...BASE_FADE_IN_METERS),
    );
    const extraBlades = this.placeBlades(
      uint(EXTRA_BLADES_PER_SIDE),
      float(EXTRA_SPACING_IN_METERS),
      vec2(...EXTRA_FADE_IN_METERS),
    );
    this.updateNodes = [
      this.resetBladeCounts().compute(LOD_SEGMENTS.length, [1]),
      baseBlades.compute(BASE_BLADES_PER_SIDE ** 2, [64]),
      extraBlades.compute(EXTRA_BLADES_PER_SIDE ** 2, [64]),
    ];
  }

  private resetBladeCounts = Fn(() => {
    const drawOffset = instanceIndex.mul(DRAW_ARGUMENTS_PER_LOD);
    const bladeCount = this.data5.element(drawOffset.add(INSTANCE_COUNT_INDEX));
    atomicStore(bladeCount, uint(0));
  });

  private placeBlades = Fn<
    [
      bladesPerSide: Node<"uint">,
      spacing: Node<"float">,
      fadeDistances: Node<"vec2">,
    ],
    void
  >(([bladesPerSide, spacing, fadeDistances]) => {
    const { uShortestBlade, uTallestBlade, uBladeWidth } = grassUniforms;
    const { uWidthVariation, uFarWidthGain, uScatterInCells } = grassUniforms;
    const { uLeanPerWind, uStrongestLean, uPressedHeight } = grassUniforms;
    const { uCalmSway, uWindySway, uSwaySpeed } = grassUniforms;
    const { uSevenSegmentsFromPixels, uFourSegmentsFromPixels } = grassUniforms;

    // the grid slides with the camera in whole cells, a cell always grows the same blade
    const sideLength = float(bladesPerSide).mul(spacing);
    const gridCenterXZ = stage.uMainCameraPosition.xz.add(
      this.uViewDirectionXZ.mul(sideLength).mul(GRID_AHEAD_SHARE),
    );
    const column = instanceIndex.mod(bladesPerSide);
    const row = instanceIndex.div(bladesPerSide);
    const cell = floor(gridCenterXZ.div(spacing))
      .sub(float(bladesPerSide).mul(0.5))
      .add(vec2(column, row));
    const cellId = uint(int(cell.y))
      .shiftLeft(16)
      .add(uint(int(cell.x)));
    const seed = cellId.mul(4).toVar();
    const scatterSeedX = hash(seed).toVar();
    const scatterSeedZ = hash(seed.add(1)).toVar();
    const fadeSeed = hash(seed.add(2)).toVar();
    const densitySeed = hash(seed.add(3)).toVar();

    const scatter = vec2(scatterSeedX, scatterSeedZ).mul(uScatterInCells);
    const rootXZ = cell.add(scatter).mul(spacing).toVar();
    const groundHeight = sampleTerrainHeight(
      rootXZ,
      texture(assets.resources.heightfield.texture),
    );
    const root = vec3(rootXZ.x, groundHeight, rootXZ.y).toVar();
    const halfHeight = uTallestBlade.mul(0.5);
    const isInView = computeSphereFrustumVisibility(
      root.add(vec3(0, halfHeight, 0)),
      halfHeight,
      stage.uMainCameraFrustumPlanes,
    );
    If(isInView.equal(0), () => {
      Return();
    });

    const noise = texture(
      assets.resources.noise,
      rootXZ.div(GRASS_NOISE_TILE_IN_METERS),
    ).level(float(0));
    const heightShare = noise.b.mul(noise.b);
    const masks = texture(
      assets.resources.terrainMasks,
      computeMapUvByPosition(rootXZ),
    ).level(float(0));
    const density = masks.r;
    const paintedHeight = remapClamp(masks.g, GRASS_STARTS_AT_MASK, 1);
    const fullLength = mix(uShortestBlade, uTallestBlade, heightShare).mul(
      paintedHeight,
    );
    const pressure = trail.samplePressure(rootXZ);
    const bladeLength = fullLength
      .mul(mix(1, uPressedHeight, pressure))
      .toVar();

    const cameraDistance = root.distance(stage.uMainCameraPosition).toVar();
    const heightInPixels = bladeLength
      .div(cameraDistance)
      .mul(this.uPixelsPerRadian)
      .toVar();
    const sizePresence = smoothstep(...VISIBLE_PIXELS, heightInPixels);
    const distancePresence = smoothstep(
      fadeDistances.y,
      fadeDistances.x,
      cameraDistance,
    );
    const presence = sizePresence
      .min(distancePresence)
      .sub(fadeSeed)
      .mul(THIN_OUT_SPEED)
      .clamp()
      .mul(step(densitySeed, density))
      .toVar();
    If(presence.equal(0), () => {
      Return();
    });

    const windVelocityXZ = weatherSystem.sampleWind(rootXZ).toVar();
    const swayRate = vec2(...SWAY_RATES)
      .mul(mix(...SWAY_RATE_SPREAD, densitySeed))
      .mul(uSwaySpeed);
    const swayPhase = vec2(scatterSeedX, fadeSeed)
      .mul(2 * Math.PI)
      .add(uGameTimeInSeconds.mul(swayRate));
    const swayStrength = windVelocityXZ.length().mul(uWindySway).add(uCalmSway);
    const push = windVelocityXZ.add(sin(swayPhase).mul(swayStrength));

    const lean = push
      .mul(bladeLength)
      .mul(bladeLength)
      .mul(uLeanPerWind)
      .toVar();
    const leanShare = lean.div(bladeLength.mul(uStrongestLean));
    const leanLimit = inverseSqrt(leanShare.dot(leanShare).add(1));

    // smoothed heights rise and fall like soft hills, their slope gives tufts a lit side
    const hill = sampleHill(rootXZ);
    const hillX = sampleHill(rootXZ.add(vec2(HILL_STEP_IN_METERS, 0)));
    const hillZ = sampleHill(rootXZ.add(vec2(0, HILL_STEP_IN_METERS)));
    const slope = vec2(hillX, hillZ)
      .sub(hill)
      .div(HILL_STEP_IN_METERS)
      .mul(paintedHeight);

    const widening = smoothstep(...WIDENING_IN_METERS, cameraDistance);
    const widthVariation = noise.g.mul(2).sub(1).mul(uWidthVariation);
    const width = uBladeWidth
      .mul(widthVariation.add(1))
      .mul(mix(1, uFarWidthGain, widening))
      .mul(presence);

    const viewDirection = stage.uMainCameraPosition.sub(root).normalize();
    const againstSun = viewDirection
      .dot(atmosphere.uLightDirection)
      .mul(-0.5)
      .add(0.5);
    const sunThrough = againstSun.mul(againstSun);
    const color = computeGrassColor(noise.g);

    const lod = step(heightInPixels, uSevenSegmentsFromPixels)
      .add(step(heightInPixels, uFourSegmentsFromPixels))
      .toUint()
      .toVar();
    const drawOffset = lod.mul(DRAW_ARGUMENTS_PER_LOD);
    const bladeCount = this.data5.element(drawOffset.add(INSTANCE_COUNT_INDEX));
    const slot = atomicAdd(bladeCount, uint(1)).toVar();
    slot.addAssign(lod.mul(BLADES_PER_LOD));

    const tiltSeed = scatterSeedZ;
    const curveSeed = fadeSeed;
    this.data1.element(slot).assign(vec4(root, bladeLength));
    this.data2
      .element(slot)
      .assign(vec4(lean.mul(leanLimit), width, heightShare));
    this.data3.element(slot).assign(vec4(color, sunThrough));
    this.data4.element(slot).assign(vec4(slope, tiltSeed, curveSeed));
  });
}

const sampleHill = Fn<[xz: Node<"vec2">], Node<"float">>(([xz]) => {
  const noiseUv = xz.div(GRASS_NOISE_TILE_IN_METERS);
  const smoothNoise = texture(assets.resources.noise, noiseUv).level(
    float(HILL_NOISE_LEVEL),
  );
  return smoothNoise.b.mul(grassUniforms.uTallestBlade);
});
