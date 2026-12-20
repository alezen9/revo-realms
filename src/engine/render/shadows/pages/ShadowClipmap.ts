import { Matrix4, Quaternion, Vector2, Vector3, type Box3 } from "three";
import type { Node } from "three/webgpu";
import {
  ceil,
  float,
  Fn,
  log2,
  smoothstep,
  uint,
  uniform,
  uvec2,
  uvec4,
  vec2,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import { timeOfDay } from "../../../environment/TimeOfDay";
import { atmosphere } from "../../atmosphere/Atmosphere";
import { renderDevice } from "../../RenderDevice";
import { stage } from "../../Stage";
import { shadowCasters } from "../casters/ShadowCasters";
import {
  SHADOW_FIRST_LEVEL,
  SHADOW_FIRST_PAGE_SIZE,
  SHADOW_LEVEL_COUNT,
  SHADOW_MAX_RADIUS_TEXELS,
  SHADOW_MIN_TEXEL_METERS,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_GRID_SIZE,
  SHADOW_PAGE_OFFSET,
  SHADOW_PAGES_PER_LEVEL,
  SHADOW_PAGE_TEXELS,
  SHADOW_SEARCH_LEVEL,
} from "../shadowConfig";

const SHADOW_PAGE_WINDOW_HALF = SHADOW_PAGE_GRID_SIZE / 2;
const CAMERA_MOVE_EPSILON_SQUARED = 0.002 ** 2;
const CAMERA_TURN_DOT_THRESHOLD = 1 - Math.cos(0.0005 / 2);
const SUN_REPROJECTION_DISTANCE_METERS = 8;
const SUN_DIRECTION_THRESHOLD_SQUARED =
  (SHADOW_MIN_TEXEL_METERS / SUN_REPROJECTION_DISTANCE_METERS) ** 2;
const LEVEL_FADE = 0.25;

export type ShadowView = ReturnType<ShadowClipmap["update"]>;

export class ShadowClipmap {
  readonly uShadowDirection = uniform(new Vector3());
  readonly uLightX = uniform(new Vector3(1, 0, 0));
  readonly uLightY = uniform(new Vector3(0, 1, 0));
  readonly uResolutionBias = uniform(1);
  readonly uMinimumLightDistance = uniform(-8);
  readonly uMaximumLightDistance = uniform(64);
  readonly drawingBufferSize = new Vector2();
  private readonly sunRayDirection = new Vector3();
  private readonly cameraPosition = new Vector3();
  private readonly cameraQuaternion = new Quaternion();
  private readonly previous = {
    camera: stage.currentCamera,
    cameraPosition: new Vector3(),
    cameraQuaternion: new Quaternion(),
    projectionMatrix: new Matrix4(),
    drawingBufferSize: new Vector2(),
    shadowDirection: new Vector3(),
    resolutionBias: -1,
    jumpRevision: -1,
  };

  update(hasSkippedFrame: boolean) {
    const { previous, drawingBufferSize, cameraPosition, cameraQuaternion } =
      this;
    const { jumpRevision } = timeOfDay;
    const hasTimeJumped = jumpRevision !== previous.jumpRevision;
    const isForced = hasTimeJumped || hasSkippedFrame;
    const shadowDirection = this.uShadowDirection.value;
    const sunRayDirection = this.sunRayDirection
      .copy(atmosphere.uSunDirection.value)
      .negate();
    const sunMove = shadowDirection.distanceToSquared(sunRayDirection);
    if (isForced || sunMove >= SUN_DIRECTION_THRESHOLD_SQUARED)
      shadowDirection.copy(sunRayDirection);

    const camera = stage.currentCamera;
    renderDevice.renderer.getDrawingBufferSize(drawingBufferSize);
    cameraPosition.copy(stage.uCurrentCameraPosition.value);
    camera.getWorldQuaternion(cameraQuaternion);
    const hasCameraMoved =
      cameraPosition.distanceToSquared(previous.cameraPosition) >
      CAMERA_MOVE_EPSILON_SQUARED;
    const cameraTurn =
      1 - Math.abs(cameraQuaternion.dot(previous.cameraQuaternion));
    const hasCameraTurned = cameraTurn > CAMERA_TURN_DOT_THRESHOLD;
    const hasViewChanged =
      camera !== previous.camera ||
      hasCameraMoved ||
      hasCameraTurned ||
      !previous.projectionMatrix.equals(camera.projectionMatrix) ||
      !previous.drawingBufferSize.equals(drawingBufferSize);
    const resolutionBias = this.uResolutionBias.value;
    const hasLevelBiasChanged = previous.resolutionBias !== resolutionBias;
    const hasSunChanged = !previous.shadowDirection.equals(shadowDirection);
    const hasDepthRangeChanged = this.updateDepthRange(hasSunChanged);
    const hasLightSpaceChanged =
      hasSunChanged || hasDepthRangeChanged || hasSkippedFrame;

    previous.camera = camera;
    if (hasViewChanged) {
      previous.cameraPosition.copy(cameraPosition);
      previous.cameraQuaternion.copy(cameraQuaternion);
    }
    previous.projectionMatrix.copy(camera.projectionMatrix);
    previous.drawingBufferSize.copy(drawingBufferSize);
    previous.resolutionBias = resolutionBias;
    previous.jumpRevision = jumpRevision;
    if (hasSunChanged) {
      previous.shadowDirection.copy(shadowDirection);
      this.updateLightBasis();
    }
    return {
      hasSunChanged,
      hasLightSpaceChanged,
      hasViewChanged,
      hasLevelBiasChanged,
    };
  }

  private updateDepthRange(canShrink: boolean) {
    const direction = this.uShadowDirection.value;
    const terrain = assets.resources.heightfield.shadowBounds;
    let minimum = getNearDistance(terrain, direction);
    let maximum = getFarDistance(terrain, direction);
    for (const caster of shadowCasters.casters) {
      if (caster.bounds.isEmpty()) continue;
      const far = getFarDistance(caster.bounds, direction);
      const near = getNearDistance(caster.bounds, direction);
      minimum = Math.min(minimum, near);
      maximum = Math.max(maximum, far);
    }
    minimum = Math.floor(minimum);
    maximum = Math.ceil(maximum) + 1;
    const { uMinimumLightDistance, uMaximumLightDistance } = this;
    if (!canShrink) {
      minimum = Math.min(minimum, uMinimumLightDistance.value);
      maximum = Math.max(maximum, uMaximumLightDistance.value);
    }
    const hasChanged =
      uMinimumLightDistance.value !== minimum ||
      uMaximumLightDistance.value !== maximum;
    uMinimumLightDistance.value = minimum;
    uMaximumLightDistance.value = maximum;
    return hasChanged;
  }

  private updateLightBasis() {
    const direction = this.uShadowDirection.value;
    const lightX = this.uLightX.value;
    const horizontalLength = Math.hypot(direction.x, direction.z);
    if (horizontalLength < 0.0001) lightX.set(1, 0, 0);
    else
      lightX.set(
        direction.z / horizontalLength,
        0,
        -direction.x / horizontalLength,
      );
    this.uLightY.value.crossVectors(direction, lightX).normalize();
  }
}

export const shadowClipmap = new ShadowClipmap();

export const getLightPosition = Fn<[worldPosition: Node<"vec3">], Node<"vec2">>(
  ([worldPosition]) => {
    const { uLightX, uLightY } = shadowClipmap;
    return vec2(worldPosition.dot(uLightX), worldPosition.dot(uLightY));
  },
);

export const getReceiverLevel = Fn<[viewDistance: Node<"float">], Node<"uint">>(
  ([viewDistance]) => {
    const distanceLevel = ceil(log2(viewDistance.max(0.0001)));
    const biasedLevel = distanceLevel
      .add(shadowClipmap.uResolutionBias)
      .sub(SHADOW_FIRST_LEVEL);
    return uint(biasedLevel.clamp(0, SHADOW_LEVEL_COUNT - 1));
  },
);

// integer part -> level
// fraction -> crossfade toward the next coarser level
const getBlendedLevel = Fn<[continuousLevel: Node<"float">], Node<"float">>(
  ([continuousLevel]) => {
    const clampedLevel = continuousLevel.max(-LEVEL_FADE).toVar();
    const level = ceil(clampedLevel).toVar();
    const progress = clampedLevel.sub(level).add(1);
    const fade = smoothstep(1 - LEVEL_FADE, 1, progress);
    return level.add(fade).min(SHADOW_LEVEL_COUNT - 1);
  },
);

export const getBlendedReceiverLevel = Fn<
  [viewDistance: Node<"float">],
  Node<"float">
>(([viewDistance]) => {
  const distanceLevel = log2(viewDistance.max(0.0001))
    .add(shadowClipmap.uResolutionBias)
    .sub(SHADOW_FIRST_LEVEL);
  return getBlendedLevel(distanceLevel);
});

export const getBlendedRadiusLevel = Fn<[radius: Node<"float">], Node<"float">>(
  ([radius]) => {
    const maxRadiusMeters = SHADOW_MAX_RADIUS_TEXELS * SHADOW_MIN_TEXEL_METERS;
    const radiusLevel = log2(radius.div(maxRadiusMeters).max(0.0001));
    // the widest radius fits the search level exactly, so it must not fade past it
    return getBlendedLevel(radiusLevel).min(SHADOW_SEARCH_LEVEL);
  },
);

export const getPageSize = Fn<[level: Node<"uint">], Node<"float">>(
  ([level]) => {
    const levelScale = float(uint(1).shiftLeft(level));
    return levelScale.mul(SHADOW_FIRST_PAGE_SIZE);
  },
);

export const getPageKey = Fn<
  [level: Node<"uint">, pageCoordinate: Node<"uvec2">],
  Node<"uint">
>(([level, pageCoordinate]) => {
  const gridX = pageCoordinate.x.mod(SHADOW_PAGE_GRID_SIZE);
  const gridY = pageCoordinate.y.mod(SHADOW_PAGE_GRID_SIZE);
  const localKey = gridY.mul(SHADOW_PAGE_GRID_SIZE).add(gridX);
  return level.mul(SHADOW_PAGES_PER_LEVEL).add(localKey);
});

export const getPageCoordinate = Fn<
  [pagePosition: Node<"vec2">],
  Node<"uvec2">
>(([pagePosition]) => pagePosition.floor().add(SHADOW_PAGE_OFFSET).toUVec2());

export const getWindowCenter = Fn<[level: Node<"uint">], Node<"uvec2">>(
  ([level]) => {
    const lightPosition = getLightPosition(stage.uCurrentCameraPosition);
    const pageSize = getPageSize(level);
    return getPageCoordinate(lightPosition.div(pageSize));
  },
);

export const getWindowPage = Fn<
  [pageKey: Node<"uint">, windowCenter: Node<"uvec2">],
  Node<"uvec2">
>(([pageKey, windowCenter]) => {
  const localKey = pageKey.mod(SHADOW_PAGES_PER_LEVEL);
  const wrapped = uvec2(
    localKey.mod(SHADOW_PAGE_GRID_SIZE),
    localKey.div(SHADOW_PAGE_GRID_SIZE),
  );
  const windowStart = windowCenter.sub(SHADOW_PAGE_WINDOW_HALF);
  const startOffset = windowStart.mod(SHADOW_PAGE_GRID_SIZE);
  const offsetInWindow = wrapped
    .add(SHADOW_PAGE_GRID_SIZE)
    .sub(startOffset)
    .mod(SHADOW_PAGE_GRID_SIZE);
  return windowStart.add(offsetInWindow);
});

export const isPageInWindow = Fn<
  [pageCoordinate: Node<"uvec2">, windowCenter: Node<"uvec2">],
  Node<"bool">
>(([pageCoordinate, windowCenter]) => {
  const shiftedPage = pageCoordinate.add(SHADOW_PAGE_WINDOW_HALF);
  const windowEnd = windowCenter.add(SHADOW_PAGE_WINDOW_HALF);
  const isPastWindowStart = shiftedPage.x
    .greaterThanEqual(windowCenter.x)
    .and(shiftedPage.y.greaterThanEqual(windowCenter.y));
  const isBeforeWindowEnd = pageCoordinate.x
    .lessThan(windowEnd.x)
    .and(pageCoordinate.y.lessThan(windowEnd.y));
  return isPastWindowStart.and(isBeforeWindowEnd);
});

// xy -> first page, zw -> last page, of light bounds clipped to the level window
export const getWindowRectangle = Fn<
  [bounds: Node<"vec4">, level: Node<"uint">],
  Node<"uvec4">
>(([bounds, level]) => {
  const pageSize = getPageSize(level).toVar();
  const center = getWindowCenter(level).toVar();
  const windowStart = vec2(center.sub(SHADOW_PAGE_WINDOW_HALF));
  const windowEnd = vec2(center.add(SHADOW_PAGE_WINDOW_HALF - 1));
  const apron = pageSize.mul(SHADOW_PAGE_APRON / SHADOW_PAGE_TEXELS);
  const first = getPageCoordinate(bounds.xy.sub(apron).div(pageSize));
  const last = getPageCoordinate(bounds.zw.add(apron).div(pageSize));
  const clippedFirst = uvec2(vec2(first).max(windowStart));
  const clippedLast = uvec2(vec2(last).min(windowEnd));
  return uvec4(clippedFirst, clippedLast);
});

export const getRectangleArea = Fn<[rectangle: Node<"uvec4">], Node<"uint">>(
  ([rectangle]) => {
    const isNonempty = rectangle.z
      .greaterThanEqual(rectangle.x)
      .and(rectangle.w.greaterThanEqual(rectangle.y));
    const size = rectangle.zw.sub(rectangle.xy).add(1);
    return isNonempty.select(size.x.mul(size.y), uint(0));
  },
);

export const EMPTY_PAGE_RANGE = [0xffffffff, 0xffffffff, 0, 0];
const boxCorner = new Vector3();

export const growPageRanges = (
  ranges: Uint32Array,
  offset: number,
  box: Box3,
) => {
  const { min, max } = box;
  const lightX = shadowClipmap.uLightX.value;
  const lightY = shadowClipmap.uLightY.value;
  let minimumX = Infinity;
  let minimumY = Infinity;
  let maximumX = -Infinity;
  let maximumY = -Infinity;
  for (let corner = 0; corner < 8; corner++) {
    boxCorner.copy(min);
    if (corner & 1) boxCorner.x = max.x;
    if (corner & 2) boxCorner.y = max.y;
    if (corner & 4) boxCorner.z = max.z;
    const lightPositionX = boxCorner.dot(lightX);
    const lightPositionY = boxCorner.dot(lightY);
    minimumX = Math.min(minimumX, lightPositionX);
    minimumY = Math.min(minimumY, lightPositionY);
    maximumX = Math.max(maximumX, lightPositionX);
    maximumY = Math.max(maximumY, lightPositionY);
  }
  for (let level = 0; level < SHADOW_LEVEL_COUNT; level++) {
    const pageSize = SHADOW_FIRST_PAGE_SIZE * 2 ** level;
    const apron = (pageSize * SHADOW_PAGE_APRON) / SHADOW_PAGE_TEXELS;
    const rangeOffset = offset + level * 4;
    const firstX = Math.floor((minimumX - apron) / pageSize);
    const firstY = Math.floor((minimumY - apron) / pageSize);
    const lastX = Math.floor((maximumX + apron) / pageSize);
    const lastY = Math.floor((maximumY + apron) / pageSize);
    const firstPageX = firstX + SHADOW_PAGE_OFFSET;
    const firstPageY = firstY + SHADOW_PAGE_OFFSET;
    const lastPageX = lastX + SHADOW_PAGE_OFFSET;
    const lastPageY = lastY + SHADOW_PAGE_OFFSET;
    ranges[rangeOffset] = Math.min(ranges[rangeOffset], firstPageX);
    ranges[rangeOffset + 1] = Math.min(ranges[rangeOffset + 1], firstPageY);
    ranges[rangeOffset + 2] = Math.max(ranges[rangeOffset + 2], lastPageX);
    ranges[rangeOffset + 3] = Math.max(ranges[rangeOffset + 3], lastPageY);
  }
};

const getNearDistance = (box: Box3, direction: Vector3) => {
  const { min, max } = box;
  const { x, y, z } = direction;
  const nearX = (x >= 0 ? min.x : max.x) * x;
  const nearY = (y >= 0 ? min.y : max.y) * y;
  const nearZ = (z >= 0 ? min.z : max.z) * z;
  return nearX + nearY + nearZ;
};

const getFarDistance = (box: Box3, direction: Vector3) => {
  const { min, max } = box;
  const { x, y, z } = direction;
  const farX = (x >= 0 ? max.x : min.x) * x;
  const farY = (y >= 0 ? max.y : min.y) * y;
  const farZ = (z >= 0 ? max.z : min.z) * z;
  return farX + farY + farZ;
};
