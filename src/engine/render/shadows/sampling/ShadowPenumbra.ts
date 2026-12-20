import type { Vector2 } from "three";
import type { Node, TextureNode, UniformNode } from "three/webgpu";
import {
  exp,
  float,
  Fn,
  If,
  Loop,
  mix,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec4,
} from "three/tsl";
import type { MainScenePass } from "../../passes/MainScenePass";
import { TexturePass } from "../../passes/TexturePass";
import { stage } from "../../Stage";
import { SHADOW_SOFT_RECEIVER_THRESHOLD } from "../shadowConfig";
import { getReceiverSlope, type ShadowSampler } from "./ShadowSampler";

const BLUR_SCALE = 0.5;
// blur distances are in half resolution pixels
const MAX_BLUR_PIXELS = 24;
const MIN_REACH_PIXELS = 1;
const TAPS_PER_SIDE = 8;
const REACH_SCALE = MAX_BLUR_PIXELS / TAPS_PER_SIDE ** 2;
const KERNEL_FALLOFF = 2;
const LIT_THRESHOLD = 0.99;
const SHADOWED_THRESHOLD = 0.5;
const DEPTH_TOLERANCE = 0.02;
const SOFT_DEPTH_TOLERANCE = 0.1;
const SHARP_RADIUS_PIXELS = 1;
const BLURRED_RADIUS_PIXELS = 2;
const EDGE_EPSILON = 0.001;

export class ShadowPenumbra {
  // x -> sharp visibility
  // y -> penumbra radius in meters
  // z -> view distance
  // w -> 1 when shadowed
  private readonly sharpPass;
  // x -> visibility
  // y -> penumbra radius in meters
  // z -> view distance
  // w -> 1 when shadowed
  private readonly horizontalPass;
  private readonly verticalPass;
  private readonly uSize: UniformNode<"vec2", Vector2>;

  constructor(
    private readonly scene: MainScenePass,
    private readonly sampler: ShadowSampler,
    private readonly uLightRadius: UniformNode<"float", number>,
  ) {
    const options = { scale: BLUR_SCALE };
    this.sharpPass = new TexturePass(
      "Shadow visibility",
      this.sharpShadow(),
      options,
    );
    const horizontal = this.blur(this.sharpPass.output, vec2(1, 0));
    this.horizontalPass = new TexturePass(
      "Shadow penumbra horizontal",
      horizontal,
      options,
    );
    const vertical = this.blur(this.horizontalPass.output, vec2(0, 1));
    this.verticalPass = new TexturePass(
      "Shadow penumbra vertical",
      vertical,
      options,
    );
    this.uSize = uniform(this.horizontalPass.size);
  }

  render() {
    this.sharpPass.render();
    this.horizontalPass.render();
    this.verticalPass.render();
  }

  // small penumbras keep the full resolution edge, wide ones take the blur
  sampleVisibility = Fn<[receiver: Node<"vec4">], Node<"float">>(
    ([receiver]) => {
      const slope = getReceiverSlope(receiver.xyz).toVar();
      const coarse = this.sharpPass.output.sample(screenUV).toVar();
      const blurred = this.verticalPass.output.sample(screenUV).toVar();
      // x -> visibility
      // y -> penumbra radius in meters
      const sharp = coarse.xy.toVar();
      const isEdge = coarse.x
        .greaterThan(EDGE_EPSILON)
        .and(coarse.x.lessThan(1 - EDGE_EPSILON));
      // away from shadow edges the half resolution result is already exact
      If(isEdge, () => {
        const shadow = this.sampler.resolveVisibility(receiver, slope);
        sharp.assign(vec2(shadow.x, shadow.y.mul(this.uLightRadius)));
      });
      const distance = receiver.w;
      const fullHeight = this.uSize.y.div(BLUR_SCALE);
      const pixelMeters = distance.mul(getPixelAngle(fullHeight));
      const isShadowed = sharp.x.lessThan(SHADOWED_THRESHOLD);
      const radius = isShadowed.select(sharp.y, blurred.y);
      const radiusPixels = radius.div(pixelMeters);
      const blend = smoothstep(
        SHARP_RADIUS_PIXELS,
        BLURRED_RADIUS_PIXELS,
        radiusPixels,
      );
      const surfaceError = blurred.z.sub(distance).abs();
      const tolerance = distance.mul(DEPTH_TOLERANCE);
      const isSameSurface = surfaceError.lessThan(tolerance);
      const visibility = mix(sharp.x, blurred.x, blend);
      return isSameSurface.select(visibility, sharp.x);
    },
  );

  // x -> sharp visibility
  // y -> penumbra radius in meters
  // z -> view distance
  // w -> 1 when shadowed
  private sharpShadow = Fn(() => {
    const { sampler } = this;
    const depth = sampler.sampleDepth(screenUV).toVar();
    const receiver = sampler.getReceiver(screenUV, depth).toVar();
    const slope = getReceiverSlope(receiver.xyz).toVar();
    const shadow = vec2(1, 0).toVar();
    If(depth.lessThan(1), () => {
      shadow.assign(sampler.resolveVisibility(receiver, slope));
    });
    const radius = shadow.y.mul(this.uLightRadius);
    const isShadowed = float(shadow.x.lessThan(SHADOWED_THRESHOLD));
    return vec4(shadow.x, radius, receiver.w, isShadowed);
  });

  private blur = Fn<[input: TextureNode, axis: Node<"vec2">], Node<"vec4">>(
    ([input, axis]) => {
      const texel = axis.div(this.uSize).toVar();
      const center = input.sample(screenUV).toVar();
      const distance = center.z;
      const before = input.sample(screenUV.sub(texel)).z;
      const after = input.sample(screenUV.add(texel)).z;
      const stepBefore = distance.sub(before);
      const stepAfter = after.sub(distance);
      const isBeforeFlatter = stepBefore.abs().lessThan(stepAfter.abs());
      const surfaceGradient = isBeforeFlatter.select(stepBefore, stepAfter);
      // grass depth is blade noise, so treat it as camera facing and match loosely
      const softness = this.scene.softShadow.sample(screenUV).level(float(0));
      const isSoftReceiver = softness.r.greaterThan(
        SHADOW_SOFT_RECEIVER_THRESHOLD,
      );
      const gradient = isSoftReceiver.select(float(0), surfaceGradient).toVar();
      const toleranceScale = isSoftReceiver.select(
        float(SOFT_DEPTH_TOLERANCE),
        float(DEPTH_TOLERANCE),
      );
      const tolerance = distance.mul(toleranceScale).toVar();
      const lateralMeters = distance.mul(getPixelAngle(this.uSize.y));
      const pixelMeters = vec2(lateralMeters, gradient).length().toVar();

      const ownRadius = center.y.div(pixelMeters).toVar();
      const reachRadius = ownRadius.toVar();
      Loop(
        { start: -TAPS_PER_SIDE, end: TAPS_PER_SIDE + 1, type: "int" },
        ({ i }) => {
          // quadratic spacing keeps small radii detectable near the center
          const tapIndex = float(i);
          const offset = tapIndex.mul(tapIndex.abs()).mul(REACH_SCALE);
          const tap = input.sample(screenUV.add(texel.mul(offset))).toVar();
          const expected = distance.add(gradient.mul(offset));
          const isSameSurface = tap.z.sub(expected).abs().lessThan(tolerance);
          const tapRadius = tap.y.div(pixelMeters);
          const isInReach = tapRadius.greaterThanEqual(offset.abs());
          const isReaching = isSameSurface.and(isInReach);
          const reachingRadius = isReaching.select(tapRadius, float(0));
          reachRadius.assign(reachRadius.max(reachingRadius));
        },
      );

      const isShadowed = center.w.greaterThan(SHADOWED_THRESHOLD);
      const radius = isShadowed.select(ownRadius, reachRadius);
      const blurRadius = radius.min(MAX_BLUR_PIXELS).toVar();
      const sum = float(0).toVar();
      const weightSum = float(0).toVar();
      Loop(
        { start: -TAPS_PER_SIDE, end: TAPS_PER_SIDE + 1, type: "int" },
        ({ i }) => {
          const kernelPosition = float(i).div(TAPS_PER_SIDE);
          const offset = kernelPosition.mul(blurRadius);
          const tap = input.sample(screenUV.add(texel.mul(offset))).toVar();
          const expected = distance.add(gradient.mul(offset));
          const surfaceError = tap.z.sub(expected).abs();
          const surfaceMatch = smoothstep(0, tolerance, surfaceError);
          const surfaceWeight = float(1).sub(surfaceMatch);
          const falloff = kernelPosition
            .mul(kernelPosition)
            .mul(KERNEL_FALLOFF);
          const kernelWeight = exp(falloff.negate());
          // a shadow only darkens pixels within its own penumbra
          const tapReach = tap.y.div(pixelMeters).max(MIN_REACH_PIXELS);
          const isLitTap = tap.x.greaterThanEqual(LIT_THRESHOLD);
          const isReachingTap = tapReach.greaterThanEqual(offset.abs());
          const reachWeight = float(isLitTap.or(isReachingTap));
          const weight = surfaceWeight.mul(kernelWeight).mul(reachWeight);
          sum.addAssign(tap.x.mul(weight));
          weightSum.addAssign(weight);
        },
      );
      const visibility = sum.div(weightSum);
      const radiusMeters = blurRadius.mul(pixelMeters);
      return vec4(visibility, radiusMeters, distance, center.w);
    },
  );
}

const getPixelAngle = Fn<[height: Node<"float">], Node<"float">>(([height]) => {
  const { uCurrentCameraProjectionInverse } = stage;
  const tanHalfFov = uCurrentCameraProjectionInverse.mul(vec4(0, 1, 0, 0)).y;
  return tanHalfFov.mul(2).div(height);
});
