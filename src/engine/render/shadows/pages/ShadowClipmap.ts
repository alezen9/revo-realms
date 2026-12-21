import { MathUtils, Matrix4, Vector2, Vector3, type Camera } from "three";
import type { Node } from "three/webgpu";
import {
  ceil,
  exp2,
  float,
  Fn,
  log2,
  smoothstep,
  uint,
  uniform,
  uvec3,
  vec3,
  vec4,
} from "three/tsl";
import {
  SHADOW_FIRST_LEVEL_REACH_METERS,
  SHADOW_FIRST_TEXEL_METERS,
  SHADOW_LAST_LEVEL,
  SHADOW_LIGHT_SIZE_DEGREES,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_PAGES_ACROSS,
  SHADOW_PAGES_PER_LEVEL,
  SHADOW_SLICE_COUNT,
} from "../shadowConfig";

const SUN_DRIFT_DISTANCE_METERS = 8;
const SUN_DRIFT_THRESHOLD_SQUARED =
  (SHADOW_FIRST_TEXEL_METERS / SUN_DRIFT_DISTANCE_METERS) ** 2;
const LEVEL_FADE = 0.25;
// distances along the sun ray stay positive, pages store them as uint
const LIGHT_DISTANCE_OFFSET_METERS = 2048;
export const LIGHT_SPACE_DEPTH_METERS = 2 * LIGHT_DISTANCE_OFFSET_METERS;
// keeps page coordinates positive on both sides of the world origin
const PAGE_COORDINATE_OFFSET = 1_000_000;
const WINDOW_SIZE = uvec3(
  SHADOW_PAGES_ACROSS,
  SHADOW_PAGES_ACROSS,
  SHADOW_SLICE_COUNT,
);
const HALF_WINDOW_SIZE = uvec3(
  SHADOW_PAGES_ACROSS / 2,
  SHADOW_PAGES_ACROSS / 2,
  SHADOW_SLICE_COUNT / 2,
);

export type ShadowFrame = {
  camera: Camera;
  directionToLight: Vector3;
  lightRevision: number;
};

export class ShadowClipmap {
  readonly uLightMatrix = uniform(new Matrix4());
  readonly uLightRadius = uniform(getLightRadius(SHADOW_LIGHT_SIZE_DEGREES));
  readonly uLevelBias = uniform(0);
  readonly uCameraLightPosition = uniform(new Vector3());
  readonly uCameraProjectionInverse = uniform(new Matrix4());
  readonly uCameraWorldMatrix = uniform(new Matrix4());
  readonly drawingBufferSize = new Vector2();
  lightSizeInDegrees = SHADOW_LIGHT_SIZE_DEGREES;
  private readonly sunRay = new Vector3();
  private readonly nextSunRay = new Vector3();
  private readonly lightX = new Vector3();
  private readonly lightY = new Vector3();
  private lightRevision = -1;

  update(frame: ShadowFrame, hasSkippedFrame: boolean) {
    const { camera, directionToLight, lightRevision } = frame;
    const { sunRay, nextSunRay, uLightRadius } = this;
    nextSunRay.copy(directionToLight).negate();
    const sunDrift = sunRay.distanceToSquared(nextSunRay);
    const hasLightJumped = lightRevision !== this.lightRevision;
    const hasDrifted = sunDrift >= SUN_DRIFT_THRESHOLD_SQUARED;
    const hasSunChanged =
      sunDrift > 0 && (hasDrifted || hasLightJumped || hasSkippedFrame);
    this.lightRevision = lightRevision;
    if (hasSunChanged) this.updateLightMatrix();

    const lightRadius = getLightRadius(this.lightSizeInDegrees);
    const hasLightSizeChanged = uLightRadius.value !== lightRadius;
    uLightRadius.value = lightRadius;

    this.uCameraProjectionInverse.value.copy(camera.projectionMatrixInverse);
    this.uCameraWorldMatrix.value.copy(camera.matrixWorld);
    this.uCameraLightPosition.value
      .setFromMatrixPosition(camera.matrixWorld)
      .applyMatrix4(this.uLightMatrix.value);
    const hasLightSpaceChanged = hasSunChanged || hasLightSizeChanged;
    return { hasSunChanged, hasLightSpaceChanged };
  }

  private updateLightMatrix() {
    const { sunRay, lightX, lightY } = this;
    sunRay.copy(this.nextSunRay);
    const isVertical = Math.hypot(sunRay.x, sunRay.z) < 0.0001;
    if (isVertical) lightX.set(1, 0, 0);
    else lightX.set(sunRay.z, 0, -sunRay.x).normalize();
    lightY.crossVectors(sunRay, lightX).normalize();
    this.uLightMatrix.value
      .makeBasis(lightX, lightY, sunRay)
      .transpose()
      .setPosition(0, 0, LIGHT_DISTANCE_OFFSET_METERS);
  }
}

const getLightRadius = (sizeInDegrees: number) =>
  Math.tan(MathUtils.degToRad(sizeInDegrees) / 2);

export const shadowClipmap = new ShadowClipmap();

// xy -> across the sun rays
// z -> along them, away from the sun
export const getLightPosition = Fn<[world: Node<"vec3">], Node<"vec3">>(
  ([world]) => shadowClipmap.uLightMatrix.mul(vec4(world, 1)).xyz,
);

// integer part -> level
// fraction -> crossfade toward the next coarser level
export const getFinestLevel = Fn<[viewDistance: Node<"float">], Node<"float">>(
  ([viewDistance]) => {
    const distanceLevel = log2(
      viewDistance.div(SHADOW_FIRST_LEVEL_REACH_METERS),
    );
    const continuousLevel = distanceLevel
      .add(shadowClipmap.uLevelBias)
      .max(-LEVEL_FADE)
      .toVar();
    const level = ceil(continuousLevel).toVar();
    const progress = continuousLevel.sub(level).add(1);
    const fade = smoothstep(1 - LEVEL_FADE, 1, progress);
    return level.add(fade).min(SHADOW_LAST_LEVEL);
  },
);

export const getTexelMeters = Fn<[level: Node<"uint">], Node<"float">>(
  ([level]) => exp2(float(level)).mul(SHADOW_FIRST_TEXEL_METERS),
);

// xy -> page width
// z -> slice depth, the distance where a caster's blur outgrows this level
export const getPageMeters = Fn<[level: Node<"uint">], Node<"vec3">>(
  ([level]) => {
    const width = getTexelMeters(level).mul(SHADOW_PAGE_TEXELS).toVar();
    const nextTexelMeters = getTexelMeters(level.add(1));
    const blurReach = nextTexelMeters.div(shadowClipmap.uLightRadius);
    const isLastLevel = level.equal(uint(SHADOW_LAST_LEVEL));
    const depth = isLastLevel.select(
      float(LIGHT_SPACE_DEPTH_METERS),
      blurReach,
    );
    return vec3(width, width, depth);
  },
);

export const getPageCoordinate = Fn<
  [lightPosition: Node<"vec3">, level: Node<"uint">],
  Node<"uvec3">
>(([lightPosition, level]) => {
  const page = lightPosition.div(getPageMeters(level)).floor();
  return uvec3(page.add(PAGE_COORDINATE_OFFSET));
});

// first corner of a page in light space, in pages
export const getPageOrigin = Fn<[coordinate: Node<"uvec3">], Node<"vec3">>(
  ([coordinate]) => vec3(coordinate).sub(PAGE_COORDINATE_OFFSET),
);

export const getPageKey = Fn<
  [coordinate: Node<"uvec3">, level: Node<"uint">],
  Node<"uint">
>(([coordinate, level]) => {
  const wrapped = coordinate.mod(WINDOW_SIZE).toVar();
  const slice = level.mul(SHADOW_SLICE_COUNT).add(wrapped.z);
  const row = slice.mul(SHADOW_PAGES_ACROSS).add(wrapped.y);
  return row.mul(SHADOW_PAGES_ACROSS).add(wrapped.x);
});

const getWindowStart = Fn<[level: Node<"uint">], Node<"uvec3">>(([level]) => {
  const { uCameraLightPosition } = shadowClipmap;
  const cameraPage = getPageCoordinate(uCameraLightPosition, level);
  return cameraPage.sub(HALF_WINDOW_SIZE);
});

export const getWindowPage = Fn<[key: Node<"uint">], Node<"uvec3">>(([key]) => {
  const level = key.div(SHADOW_PAGES_PER_LEVEL);
  const row = key.div(SHADOW_PAGES_ACROSS).toVar();
  const slice = row.div(SHADOW_PAGES_ACROSS);
  const wrapped = uvec3(key, row, slice).mod(WINDOW_SIZE);
  const start = getWindowStart(level).toVar();
  const offset = wrapped.add(WINDOW_SIZE).sub(start.mod(WINDOW_SIZE));
  return start.add(offset.mod(WINDOW_SIZE));
});

export const isPageInWindow = Fn<
  [coordinate: Node<"uvec3">, level: Node<"uint">],
  Node<"bool">
>(([coordinate, level]) => {
  // uint wraps, so a page before the start fails too
  const offset = coordinate.sub(getWindowStart(level)).toVar();
  return offset.x
    .lessThan(SHADOW_PAGES_ACROSS)
    .and(offset.y.lessThan(SHADOW_PAGES_ACROSS))
    .and(offset.z.lessThan(SHADOW_SLICE_COUNT));
});

// the pages a light space box draws into, clipped to the level's window
export const getFirstPage = Fn<
  [minimum: Node<"vec3">, level: Node<"uint">],
  Node<"uvec3">
>(([minimum, level]) => {
  const apron = getTexelMeters(level).mul(SHADOW_PAGE_APRON);
  const corner = minimum.sub(vec3(apron, apron, 0));
  const first = getPageCoordinate(corner, level);
  return uvec3(vec3(first).max(vec3(getWindowStart(level))));
});

export const getLastPage = Fn<
  [maximum: Node<"vec3">, level: Node<"uint">],
  Node<"uvec3">
>(([maximum, level]) => {
  const apron = getTexelMeters(level).mul(SHADOW_PAGE_APRON);
  const corner = maximum.add(vec3(apron, apron, 0));
  // a page also stores the slice before its own
  const last = getPageCoordinate(corner, level).add(uvec3(0, 0, 1));
  const windowEnd = getWindowStart(level).add(WINDOW_SIZE).sub(1);
  return uvec3(vec3(last).min(vec3(windowEnd)));
});
