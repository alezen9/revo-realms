import type { Node } from "three/webgpu";
import { dFdx, dFdy, float, Fn, getViewPosition, vec2, vec4 } from "three/tsl";
import { stage } from "../../Stage";
import { getLightPosition, shadowClipmap } from "../pages/ShadowClipmap";

const MAX_RECEIVER_SLOPE = 4;
const MIN_DETERMINANT = 1e-12;

// xyz -> world position
// w -> view distance
export const getReceiver = Fn<
  [uv: Node<"vec2">, depth: Node<"float">],
  Node<"vec4">
>(([uv, depth]) => {
  const projectionInverse = stage.uCurrentCameraProjectionInverse;
  const view = getViewPosition(uv, depth, projectionInverse).toVar();
  const viewPosition = vec4(view, 1);
  const world = stage.uCurrentCameraWorldMatrix.mul(viewPosition).xyz;
  return vec4(world, view.length());
});

export const getReceiverSlope = Fn<[world: Node<"vec3">], Node<"vec2">>(
  ([world]) => {
    const lightPosition = getLightPosition(world);
    const lightDistance = world.dot(shadowClipmap.uShadowDirection);
    const lightDx = dFdx(lightPosition).toVar();
    const lightDy = dFdy(lightPosition).toVar();
    const distanceDx = dFdx(lightDistance).toVar();
    const distanceDy = dFdy(lightDistance).toVar();
    const determinant = lightDx.x.mul(lightDy.y).sub(lightDx.y.mul(lightDy.x));
    const determinantSize = determinant.abs();
    const divisor = determinantSize.max(MIN_DETERMINANT);
    const safeDeterminant = determinant
      .greaterThanEqual(0)
      .select(divisor, divisor.negate());
    const slopeX = distanceDx.mul(lightDy.y).sub(distanceDy.mul(lightDx.y));
    const slopeY = lightDx.x.mul(distanceDy).sub(lightDy.x.mul(distanceDx));
    const slope = vec2(slopeX, slopeY).div(safeDeterminant);
    const slopeLength = slope.length().max(MAX_RECEIVER_SLOPE);
    const slopeScale = float(MAX_RECEIVER_SLOPE).div(slopeLength);
    const clampedSlope = slope.mul(slopeScale);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);
