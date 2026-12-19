import { MathUtils, type Vector2 } from "three";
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
import type { DebugFolder } from "../../../debug/DebugPanel";
import { TexturePass } from "../../passes/TexturePass";
import { stage } from "../../Stage";

const SUN_SIZE_DEGREES = 0.3;
const BLUR_SCALE = 0.5;
// blur distances are in half resolution pixels
const MAX_BLUR_PIXELS = 24;
const MIN_REACH_PIXELS = 1;
const LIT_THRESHOLD = 0.99;
const TAPS_PER_SIDE = 8;
const REACH_SCALE = MAX_BLUR_PIXELS / TAPS_PER_SIDE ** 2;
const DEPTH_TOLERANCE = 0.02;
const EDGE_THRESHOLD = 0.002;

export class ShadowPenumbraBlur {
  private readonly uSunRadius = uniform(
    MathUtils.degToRad(SUN_SIZE_DEGREES) / 2,
  );
  private readonly settings = { sunSize: SUN_SIZE_DEGREES };
  // x -> sharp visibility, y -> blocker gap in meters, z -> view distance, w -> 1 when shadowed
  private readonly sharpPass;
  // x -> visibility, y -> penumbra radius in meters, z -> view distance, w -> 1 when shadowed
  private readonly horizontalPass;
  private readonly verticalPass;
  private readonly uSharpSize: UniformNode<"vec2", Vector2>;
  private readonly uSize: UniformNode<"vec2", Vector2>;

  constructor(sharpShadow: Node<"vec4">) {
    const options = { scale: BLUR_SCALE };
    this.sharpPass = new TexturePass("Shadow visibility", sharpShadow);
    const horizontal = this.blur(
      this.sharpPass.output,
      vec2(1, 0),
      this.uSunRadius,
    );
    this.horizontalPass = new TexturePass(
      "Shadow penumbra horizontal",
      horizontal,
      options,
    );
    const vertical = this.blur(
      this.horizontalPass.output,
      vec2(0, 1),
      float(1),
    );
    this.verticalPass = new TexturePass(
      "Shadow penumbra vertical",
      vertical,
      options,
    );
    this.uSharpSize = uniform(this.sharpPass.size);
    this.uSize = uniform(this.horizontalPass.size);
  }

  render() {
    this.sharpPass.render();
    this.horizontalPass.render();
    this.verticalPass.render();
  }

  // small penumbras keep the full resolution edge, wide ones take the blur
  sampleVisibility = Fn<[], Node<"float">>(() => {
    const sharp = this.sharpPass.output.sample(screenUV).toVar();
    const blurred = this.verticalPass.output.sample(screenUV).toVar();
    const distance = sharp.z;
    const pixelAngle = getPixelAngle(this.uSharpSize.y);
    const pixelMeters = distance.mul(pixelAngle);
    const isShadowed = sharp.w.greaterThan(0.5);
    const ownRadius = sharp.y.mul(this.uSunRadius);
    const radius = isShadowed.select(ownRadius, blurred.y);
    const blend = smoothstep(1, 2, radius.div(pixelMeters));
    const surfaceError = blurred.z.sub(distance).abs();
    const isSameSurface = surfaceError.lessThan(distance.mul(DEPTH_TOLERANCE));
    const visibility = mix(sharp.x, blurred.x, blend);
    return isSameSurface.select(visibility, sharp.x);
  });

  debug(folder: DebugFolder) {
    folder
      .addBinding(this.settings, "sunSize", {
        label: "Sun size",
        min: 0,
        max: 5,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        this.uSunRadius.value = MathUtils.degToRad(value) / 2;
      });
  }

  // lit pixels borrow the radius of shadows reaching them, so penumbras straddle edges;
  // shadowed pixels keep their own, so a near caster stays sharp beside a far one
  private blur = Fn<
    [input: TextureNode, axis: Node<"vec2">, radiusScale: Node<"float">],
    Node<"vec4">
  >(([input, axis, radiusScale]) => {
    const uv = screenUV;
    const texel = axis.div(this.uSize).toVar();
    const center = input.sample(uv).toVar();
    const distance = center.z;
    const before = input.sample(uv.sub(texel)).z;
    const after = input.sample(uv.add(texel)).z;
    const stepBefore = distance.sub(before);
    const stepAfter = after.sub(distance);
    const isBeforeFlatter = stepBefore.abs().lessThan(stepAfter.abs());
    const gradient = isBeforeFlatter.select(stepBefore, stepAfter).toVar();
    const pixelAngle = getPixelAngle(this.uSize.y);
    const pixelMeters = vec2(distance.mul(pixelAngle), gradient)
      .length()
      .toVar();
    const tolerance = distance.mul(DEPTH_TOLERANCE).toVar();

    const radius = center.y.mul(radiusScale).div(pixelMeters).toVar();
    const lowest = center.x.toVar();
    const highest = center.x.toVar();
    Loop(
      { start: -TAPS_PER_SIDE, end: TAPS_PER_SIDE + 1, type: "int" },
      ({ i }) => {
        // quadratic spacing keeps small radii detectable near the center
        const tapIndex = float(i);
        const offset = tapIndex.mul(tapIndex.abs()).mul(REACH_SCALE);
        const tap = input.sample(uv.add(texel.mul(offset))).toVar();
        const expected = distance.add(gradient.mul(offset));
        const isSameSurface = tap.z.sub(expected).abs().lessThan(tolerance);
        const tapRadius = tap.y.mul(radiusScale).div(pixelMeters);
        const isInReach = tapRadius.greaterThanEqual(offset.abs());
        const reachingRadius = radius.max(tapRadius);
        const isReaching = isSameSurface.and(isInReach);
        radius.assign(isReaching.select(reachingRadius, radius));
        lowest.assign(isSameSurface.select(lowest.min(tap.x), lowest));
        highest.assign(isSameSurface.select(highest.max(tap.x), highest));
      },
    );

    const isShadowed = center.w.greaterThan(0.5);
    const ownRadius = center.y.mul(radiusScale).div(pixelMeters);
    const reachRadius = isShadowed.select(ownRadius, radius);
    const blurRadius = reachRadius.min(MAX_BLUR_PIXELS).toVar();
    const visibility = center.x.toVar();
    const hasEdge = highest.sub(lowest).greaterThan(EDGE_THRESHOLD);
    If(hasEdge.and(blurRadius.greaterThan(0.5)), () => {
      const sum = float(0).toVar();
      const weightSum = float(0).toVar();
      Loop(
        { start: -TAPS_PER_SIDE, end: TAPS_PER_SIDE + 1, type: "int" },
        ({ i }) => {
          const kernelPosition = float(i).div(TAPS_PER_SIDE);
          const offset = kernelPosition.mul(blurRadius);
          const tap = input.sample(uv.add(texel.mul(offset))).toVar();
          const expected = distance.add(gradient.mul(offset));
          const surfaceError = tap.z.sub(expected).abs();
          const surfaceWeight = float(1).sub(
            smoothstep(0, tolerance, surfaceError),
          );
          const kernelWeight = exp(kernelPosition.mul(kernelPosition).mul(-2));
          // a shadow only darkens pixels within its own penumbra
          const tapReach = tap.y
            .mul(radiusScale)
            .div(pixelMeters)
            .max(MIN_REACH_PIXELS);
          const isLitTap = tap.x.greaterThanEqual(LIT_THRESHOLD);
          const isReachingTap = tapReach.greaterThanEqual(offset.abs());
          const reachWeight = float(isLitTap.or(isReachingTap));
          const weight = surfaceWeight.mul(kernelWeight).mul(reachWeight);
          sum.addAssign(tap.x.mul(weight));
          weightSum.addAssign(weight);
        },
      );
      visibility.assign(sum.div(weightSum));
    });
    return vec4(visibility, blurRadius.mul(pixelMeters), distance, center.w);
  });
}

const getPixelAngle = Fn<[height: Node<"float">], Node<"float">>(([height]) => {
  const { uCurrentCameraProjectionInverse } = stage;
  const tanHalfFov = uCurrentCameraProjectionInverse.mul(vec4(0, 1, 0, 0)).y;
  return tanHalfFov.mul(2).div(height);
});
