import {
  exp,
  float,
  floor,
  Fn,
  hash,
  instancedArray,
  instanceIndex,
  Loop,
  mix,
  PI2,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { Color, type Node, Vector3 } from "three/webgpu";

import { uGameTime } from "../../engine/loop/gameTime";
import { ComputeTasks } from "../../engine/render/compute/ComputeTask";
import { sampleTerrainHeight } from "../terrain/heightfield";
import { assets } from "../../engine/assets/Assets";
import { wind } from "../Wind";

export const STREAK_COUNT = 12;
export const SEGMENT_COUNT = 24;
export const SPINE_POINT_COUNT = SEGMENT_COUNT + 1;
const FIELD_HALF_SIZE = 60;
const TRAIL_LENGTH = 24;
const TOTAL_SPINE_POINT_COUNT = STREAK_COUNT * SPINE_POINT_COUNT;
const RECYCLE_DISTANCE = FIELD_HALF_SIZE + TRAIL_LENGTH;
const EDGE_FADE_SIZE = 18;
const FORWARD_BIAS = 25;
const STREAK_SPEED = 18;
const GROUND_CLEARANCE = 0.16;
const HEIGHT_FOLLOW_RATE = 2.5;
const SPAWN_FADE_DISTANCE = 12;
const GOLDEN_RATIO_CONJUGATE = (Math.sqrt(5) - 1) / 2;
const HEIGHT_SEQUENCE_STEP = Math.SQRT2 - 1;
const STREAK_WORKGROUP_SIZE = 16;

export const streakUniforms = {
  uPlayerPosition: uniform(new Vector3()),
  uDelta: uniform(0),
  uReset: uniform(1),
  uColor: uniform(new Color().setRGB(0.42, 0.47, 0.43)),
  uSpeed: uniform(1.5),
  uHeight: uniform(10),
  uWidth: uniform(0.2),
  uCurveAmplitude: uniform(3.2),
  uCurveWavelength: uniform(48),
};

export class WindStreaksCompute extends ComputeTasks {
  // x -> curve origin x
  // y -> curve origin z
  // z -> travelled arc
  // w -> smoothed height
  private readonly data1 = instancedArray(STREAK_COUNT, "vec4");
  // x -> world x
  // y -> world y
  // z -> world z
  // w -> visibility
  readonly data2 = instancedArray(TOTAL_SPINE_POINT_COUNT, "vec4");
  readonly initNodes;
  readonly updateNodes;

  constructor() {
    super("WindStreaks");
    this.data1.value.name = "windStreaks.streaks";
    this.data2.value.name = "windStreaks.spinePoints";
    const computeUpdate = this.updateStreaks().compute(STREAK_COUNT, [
      STREAK_WORKGROUP_SIZE,
    ]);
    this.initNodes = [computeUpdate];
    this.updateNodes = [computeUpdate];
  }

  private updateStreaks = Fn(() => {
    const streakIndex = float(instanceIndex);
    const seed = hash(streakIndex);
    const variation = streakIndex.mul(HEIGHT_SEQUENCE_STEP).fract();
    const streak = this.data1.element(instanceIndex);
    const origin = streak.xy.toVar();

    const speedVariation = mix(0.88, 1.12, seed);
    const speed = float(STREAK_SPEED)
      .mul(streakUniforms.uSpeed)
      .mul(speedVariation);
    const arcStep = speed
      .mul(wind.uIntensityDirectional)
      .mul(streakUniforms.uDelta);
    const arc = streak.z.add(arcStep);

    const headXZ = getCurveXZ(origin, arc, seed, wind.uDirection);
    const headOffset = headXZ.sub(getFieldCenter(wind.uDirection));
    const alongDistance = headOffset.dot(wind.uDirection);
    const isRecycling = step(RECYCLE_DISTANCE, alongDistance);
    const shouldReset = streakUniforms.uReset.max(isRecycling).toVar();
    const nextOrigin = mix(
      origin,
      getSpawnOrigin(streakIndex, wind.uDirection),
      shouldReset,
    );
    const nextArc = mix(arc, float(0), shouldReset);
    const nextHeadXZ = getCurveXZ(nextOrigin, nextArc, seed, wind.uDirection);
    const headTerrainHeight = sampleTerrainHeight(
      nextHeadXZ,
      texture(assets.resources.heightfield.texture),
    );
    const heightVariation = mix(0.05, 0.9, variation.mul(variation));
    const hoverHeight = streakUniforms.uHeight.mul(heightVariation);
    const targetHeight = headTerrainHeight
      .add(hoverHeight)
      .add(GROUND_CLEARANCE);
    const followDecay = exp(
      streakUniforms.uDelta.mul(HEIGHT_FOLLOW_RATE).negate(),
    );
    const heightFollow = float(1).sub(followDecay);
    const movedHeight = mix(streak.w, targetHeight, heightFollow);
    const nextHeight = mix(movedHeight, targetHeight, shouldReset);

    streak.assign(vec4(nextOrigin.x, nextOrigin.y, nextArc, nextHeight));

    const baseIndex = streakIndex.mul(SPINE_POINT_COUNT);
    Loop(SPINE_POINT_COUNT, ({ i }) => {
      const trailProgress = float(i).div(SEGMENT_COUNT);
      const pointArc = nextArc.sub(trailProgress.mul(TRAIL_LENGTH));
      const positionXZ = getCurveXZ(
        nextOrigin,
        pointArc,
        seed,
        wind.uDirection,
      );
      const terrainHeight = sampleTerrainHeight(
        positionXZ,
        texture(assets.resources.heightfield.texture),
      );
      const clearedTerrainHeight = terrainHeight.add(GROUND_CLEARANCE);
      const height = nextHeight.max(clearedTerrainHeight);
      const position = vec3(positionXZ.x, height, positionXZ.y);
      const visibility = getVisibility(
        position,
        nextArc,
        wind.uDirection,
        wind.uIntensityDirectional,
      );

      this.data2
        .element(baseIndex.add(float(i)))
        .assign(vec4(position, visibility));
    });
  });
}

const getWindSide = Fn<[direction: Node<"vec2">], Node<"vec3">>(([direction]) =>
  vec3(direction.y.negate(), 0, direction.x),
);

const getFieldCenter = Fn<[direction: Node<"vec2">], Node<"vec2">>(
  ([direction]) =>
    streakUniforms.uPlayerPosition.xz.add(direction.mul(FORWARD_BIAS)),
);

const getCurveXZ = Fn<
  [
    origin: Node<"vec2">,
    arc: Node<"float">,
    seed: Node<"float">,
    direction: Node<"vec2">,
  ],
  Node<"vec2">
>(([origin, arc, seed, direction]) => {
  const reference = origin.add(direction.mul(arc));
  const waveNumber = float(PI2).div(streakUniforms.uCurveWavelength);
  const lateral = sin(arc.mul(waveNumber).add(seed.mul(PI2))).mul(
    streakUniforms.uCurveAmplitude,
  );
  return reference.add(getWindSide(direction).xz.mul(lateral));
});

const getSpawnOrigin = Fn<
  [streakIndex: Node<"float">, direction: Node<"vec2">],
  Node<"vec2">
>(([streakIndex, direction]) => {
  const gustOffset = hash(floor(uGameTime));
  const lane = gustOffset.add(streakIndex.mul(GOLDEN_RATIO_CONJUGATE)).fract();
  const alongSequence = gustOffset.add(streakIndex.div(STREAK_COUNT)).fract();
  const spreadAlong = mix(-RECYCLE_DISTANCE, FIELD_HALF_SIZE, alongSequence);
  const along = mix(
    float(-RECYCLE_DISTANCE),
    spreadAlong,
    streakUniforms.uReset,
  );
  const lateral = mix(FIELD_HALF_SIZE * -0.85, FIELD_HALF_SIZE * 0.85, lane);
  return getFieldCenter(direction)
    .add(direction.mul(along))
    .add(getWindSide(direction).xz.mul(lateral));
});

const getVisibility = Fn<
  [
    position: Node<"vec3">,
    lifecycleDistance: Node<"float">,
    direction: Node<"vec2">,
    intensity: Node<"float">,
  ],
  Node<"float">
>(([position, lifecycleDistance, direction, intensity]) => {
  const relativePosition = position.xz.sub(getFieldCenter(direction)).abs();
  const fieldDistance = relativePosition.x.max(relativePosition.y);
  const fieldFade = float(1).sub(
    smoothstep(
      FIELD_HALF_SIZE - EDGE_FADE_SIZE,
      FIELD_HALF_SIZE,
      fieldDistance,
    ),
  );
  const spawnFade = smoothstep(0, SPAWN_FADE_DISTANCE, lifecycleDistance);
  return intensity.mul(fieldFade).mul(spawnFade);
});
