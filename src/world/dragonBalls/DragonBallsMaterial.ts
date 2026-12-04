import type { Graphics } from "../../rendering/Graphics";
import type { Atmosphere } from "../../rendering/atmosphere/Atmosphere";
import {
  Fn,
  attribute,
  cameraPosition,
  float,
  hash,
  instanceIndex,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { RevoLambertMaterial } from "../../rendering/materials/RevoLambertMaterial";
import { config, uniforms } from "./dragonBallsConfig";

type FloatNode = Node<"float">;
type Vec3Node = Node<"vec3">;

const { BALL_COUNT, SHARD_MAX_DELAY, SHARD_SPREAD, STAR_STAGGER } = config;

export class DragonBallsMaterial extends RevoLambertMaterial {
  constructor(graphics: Graphics) {
    super(graphics.atmosphere);
    const outward = normalWorld;
    const viewRay = positionWorld.sub(cameraPosition).normalize();
    const facing = outward.dot(viewRay).abs();
    const awayFromFacing = float(1).sub(facing);
    const border = awayFromFacing.pow(uniforms.uBorderSharpness);
    const tint = uniforms.uTint.mul(uniforms.uTintDiffuseScale);
    const borderColor = uniforms.uBorderColor.mul(uniforms.uBorderDiffuseScale);
    this.colorNode = mix(tint, borderColor, border);

    const { sunDirection, sunRadiance } = graphics.atmosphere;
    const halfway = sunDirection.sub(viewRay).normalize();
    const highlight = outward
      .dot(halfway)
      .saturate()
      .pow(uniforms.uShininess)
      .mul(uniforms.uSpecular);
    const sunHighlight = sunRadiance.mul(highlight);
    this.emissiveNode = sunHighlight;
    this.extraDirectSunNode = sunHighlight;

    this.softShadowNode = uniforms.uShadowSoftness;

    this.transparent = true;
    this.opacityNode = uniforms.uOpacity;
  }
}

export class DragonBallStarsMaterial extends RevoLambertMaterial {
  constructor(atmosphere: Atmosphere) {
    super(atmosphere);
    this.colorNode = uniforms.uStarColor.mul(uniforms.uStarDiffuseScale);
  }
}

export class DragonBallShardsMaterial extends DragonBallsMaterial {
  constructor(graphics: Graphics) {
    super(graphics);
    const { uFlightStart, uFlightEnd, uFlightHeight, uFlightProgress } =
      uniforms;
    // xyz -> shard center around the ball center, w -> shard index
    const shard = attribute<"vec4">("shard");
    const shardCenter = shard.xyz;
    const shardDelay = hash(shard.w).mul(SHARD_MAX_DELAY);
    const maxShardDelay = float(SHARD_MAX_DELAY);
    const shardProgress = getDelayedProgress(
      uFlightProgress,
      shardDelay,
      maxShardDelay,
    );
    const arcPoint = getArcPoint(
      uFlightStart,
      uFlightEnd,
      uFlightHeight,
      shardProgress,
    );
    const spreadScale = shardProgress.mul(SHARD_SPREAD).add(1);
    const spreadCenter = shardCenter.mul(spreadScale);
    const shrink = float(1).sub(shardProgress);
    const shrunkCorner = positionLocal.sub(shardCenter).mul(shrink);
    this.positionNode = arcPoint.add(spreadCenter).add(shrunkCorner);
    this.emissiveNode = uniforms.uBorderColor.mul(uniforms.uFlightGlow);
  }
}

export class DragonBallFlyingStarsMaterial extends DragonBallStarsMaterial {
  constructor(atmosphere: Atmosphere) {
    super(atmosphere);
    const { uFlightStart, uFlightEnd, uFlightHeight, uFlightProgress } =
      uniforms;
    const starDelay = float(instanceIndex).mul(STAR_STAGGER);
    const maxStarDelay = float(STAR_STAGGER * (BALL_COUNT - 1));
    const starProgress = getDelayedProgress(
      uFlightProgress,
      starDelay,
      maxStarDelay,
    );
    const arcPoint = getArcPoint(
      uFlightStart,
      uFlightEnd,
      uFlightHeight,
      starProgress,
    );
    const travel = arcPoint.sub(uFlightStart);
    this.positionNode = positionLocal.add(travel);
    this.emissiveNode = uniforms.uStarColor.mul(uniforms.uFlightGlow);
  }
}

type DelayedProgressArgs = [
  progress: FloatNode,
  delay: FloatNode,
  maxDelay: FloatNode,
];

const getDelayedProgress = Fn<DelayedProgressArgs, FloatNode>(
  ([progress, delay, maxDelay]) => {
    const window = float(1).sub(maxDelay);
    const delayedProgress = progress.sub(delay).div(window);
    return delayedProgress.saturate();
  },
);

type ArcPointArgs = [
  start: Vec3Node,
  end: Vec3Node,
  height: FloatNode,
  progress: FloatNode,
];

const getArcPoint = Fn<ArcPointArgs, Vec3Node>(
  ([start, end, height, progress]) => {
    const remaining = float(1).sub(progress);
    const lift = progress.mul(remaining).mul(4).mul(height);
    const groundPoint = mix(start, end, progress);
    const liftOffset = vec3(0, lift, 0);
    return groundPoint.add(liftOffset);
  },
);
