import type { Assets } from "../../engine/assets/Assets";
import type { Wind } from "../Wind";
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
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { gameTime } from "../../engine/loop/gameTime";
import { sampleTerrainHeight } from "../environment/terrain";
import { config, uniforms } from "./windStreaksConfig";

const {
  FORWARD_BIAS,
  GOLDEN_RATIO_CONJUGATE,
  STREAK_COUNT,
  RECYCLE_DISTANCE,
  FIELD_HALF_SIZE,
  EDGE_FADE_SIZE,
  SPAWN_FADE_DISTANCE,
  TOTAL_SPINE_POINT_COUNT,
  HEIGHT_SEQUENCE_STEP,
  STREAK_SPEED,
  GROUND_CLEARANCE,
  HEIGHT_FOLLOW_RATE,
  SPINE_POINT_COUNT,
  SEGMENT_COUNT,
  TRAIL_LENGTH,
  STREAK_WORKGROUP_SIZE,
} = config;

export class WindStreaksCompute {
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
  readonly computeUpdate;

  constructor(
    private readonly assets: Assets,
    private readonly wind: Wind,
  ) {
    this.data1.value.name = "windStreaks.streaks";
    this.data2.value.name = "windStreaks.spinePoints";
    this.computeUpdate = this.updateStreaks().compute(STREAK_COUNT, [
      STREAK_WORKGROUP_SIZE,
    ]);
  }

  private updateStreaks = Fn(() => {
    const streakIndex = float(instanceIndex);
    const seed = hash(streakIndex);
    const variation = streakIndex.mul(HEIGHT_SEQUENCE_STEP).fract();
    const streak = this.data1.element(instanceIndex);
    const origin = streak.xy.toVar();

    const speedVariation = mix(0.88, 1.12, seed);
    const speed = float(STREAK_SPEED).mul(uniforms.uSpeed).mul(speedVariation);
    const arcStep = speed
      .mul(this.wind.uIntensityDirectional)
      .mul(uniforms.uDelta);
    const arc = streak.z.add(arcStep);

    const headXZ = getCurveXZ(origin, arc, seed, this.wind.uDirection);
    const headOffset = headXZ.sub(getFieldCenter(this.wind.uDirection));
    const alongDistance = headOffset.dot(this.wind.uDirection);
    const isRecycling = step(RECYCLE_DISTANCE, alongDistance);
    const shouldReset = uniforms.uReset.max(isRecycling).toVar();
    const nextOrigin = mix(
      origin,
      getSpawnOrigin(streakIndex, this.wind.uDirection),
      shouldReset,
    );
    const nextArc = mix(arc, float(0), shouldReset);
    const nextHeadXZ = getCurveXZ(
      nextOrigin,
      nextArc,
      seed,
      this.wind.uDirection,
    );
    const headTerrainHeight = sampleTerrainHeight(
      nextHeadXZ,
      texture(this.assets.resources.heightfield.texture),
    );
    const heightVariation = mix(0.05, 0.9, variation.mul(variation));
    const hoverHeight = uniforms.uHeight.mul(heightVariation);
    const targetHeight = headTerrainHeight
      .add(hoverHeight)
      .add(GROUND_CLEARANCE);
    const followDecay = exp(uniforms.uDelta.mul(HEIGHT_FOLLOW_RATE).negate());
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
        this.wind.uDirection,
      );
      const terrainHeight = sampleTerrainHeight(
        positionXZ,
        texture(this.assets.resources.heightfield.texture),
      );
      const clearedTerrainHeight = terrainHeight.add(GROUND_CLEARANCE);
      const height = nextHeight.max(clearedTerrainHeight);
      const position = vec3(positionXZ.x, height, positionXZ.y);
      const visibility = getVisibility(
        position,
        nextArc,
        this.wind.uDirection,
        this.wind.uIntensityDirectional,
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
  ([direction]) => uniforms.uPlayerPosition.xz.add(direction.mul(FORWARD_BIAS)),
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
  const waveNumber = float(PI2).div(uniforms.uCurveWavelength);
  const lateral = sin(arc.mul(waveNumber).add(seed.mul(PI2))).mul(
    uniforms.uCurveAmplitude,
  );
  return reference.add(getWindSide(direction).xz.mul(lateral));
});

const getSpawnOrigin = Fn<
  [streakIndex: Node<"float">, direction: Node<"vec2">],
  Node<"vec2">
>(([streakIndex, direction]) => {
  const gustOffset = hash(floor(gameTime));
  const lane = gustOffset.add(streakIndex.mul(GOLDEN_RATIO_CONJUGATE)).fract();
  const alongSequence = gustOffset.add(streakIndex.div(STREAK_COUNT)).fract();
  const spreadAlong = mix(-RECYCLE_DISTANCE, FIELD_HALF_SIZE, alongSequence);
  const along = mix(float(-RECYCLE_DISTANCE), spreadAlong, uniforms.uReset);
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
