import {
  Matrix4,
  Quaternion,
  Vector2,
  Vector3,
  type Box3,
  type Camera,
} from "three";
import type { Node, UniformNode, WebGPURenderer } from "three/webgpu";
import {
  ceil,
  float,
  Fn,
  log2,
  smoothstep,
  uint,
  uniform,
  uvec2,
  vec2,
} from "three/tsl";
import {
  SHADOW_FIRST_LEVEL,
  SHADOW_FIRST_PAGE_SIZE,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_GRID_SIZE,
  SHADOW_PAGE_OFFSET,
  SHADOW_PAGES_PER_LEVEL,
} from "../shadowConfig";

const SHADOW_PAGE_WINDOW_HALF = SHADOW_PAGE_GRID_SIZE / 2;
const RECEIVER_LEVEL_FADE = 0.25;

export const shadowResolutionBias = uniform(1);
export const shadowSoftReceiverLevelBias = uniform(4);

export type ShadowLightBasis = {
  x: Node<"vec3">;
  y: Node<"vec3">;
};

export const computeLightBasis = (
  sunDirection: Vector3,
  lightX: Vector3,
  lightY: Vector3,
) => {
  const horizontalLength = Math.hypot(sunDirection.x, sunDirection.z);
  if (horizontalLength < 0.0001) lightX.set(1, 0, 0);
  else
    lightX.set(
      sunDirection.z / horizontalLength,
      0,
      -sunDirection.x / horizontalLength,
    );
  lightY.crossVectors(sunDirection, lightX).normalize();
};

export const getLightPosition = Fn<
  [worldPosition: Node<"vec3">, lightBasis: ShadowLightBasis],
  Node<"vec2">
>(([worldPosition, lightBasis]) =>
  vec2(worldPosition.dot(lightBasis.x), worldPosition.dot(lightBasis.y)),
);

export const getReceiverLevel = Fn<[viewDistance: Node<"float">], Node<"uint">>(
  ([viewDistance]) => {
    const distanceLevel = ceil(log2(viewDistance.max(0.0001)));
    const biasedLevel = distanceLevel
      .add(shadowResolutionBias)
      .sub(SHADOW_FIRST_LEVEL);
    return uint(biasedLevel.clamp(0, SHADOW_LEVEL_COUNT - 1));
  },
);

// fades toward the next level before the switch, so the penumbra cap never halves in one step
export const getReceiverLevelFade = Fn<
  [viewDistance: Node<"float">],
  Node<"float">
>(([viewDistance]) => {
  const distanceLevel = log2(viewDistance.max(0.0001))
    .add(shadowResolutionBias)
    .sub(SHADOW_FIRST_LEVEL);
  const level = ceil(distanceLevel);
  const levelProgress = distanceLevel.sub(level).add(1);
  const fade = smoothstep(1 - RECEIVER_LEVEL_FADE, 1, levelProgress);
  const hasNextLevel = level
    .greaterThanEqual(0)
    .and(level.lessThan(SHADOW_LEVEL_COUNT - 1));
  return hasNextLevel.select(fade, float(0));
});

export const getSoftReceiverLevel = Fn<
  [viewDistance: Node<"float">, softness: Node<"float">],
  Node<"float">
>(([viewDistance, softness]) => {
  const distanceLevel = log2(viewDistance.max(0.0001)).add(0.5);
  const softnessBias = softness.mul(shadowSoftReceiverLevelBias);
  const biasedLevel = distanceLevel
    .add(shadowResolutionBias)
    .add(softnessBias)
    .sub(SHADOW_FIRST_LEVEL);
  return biasedLevel.clamp(0, SHADOW_LEVEL_COUNT - 1);
});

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

export const getWindowCenter = Fn<
  [
    cameraPosition: Node<"vec3">,
    lightBasis: ShadowLightBasis,
    level: Node<"uint">,
  ],
  Node<"uvec2">
>(([cameraPosition, lightBasis, level]) => {
  const lightPosition = getLightPosition(cameraPosition, lightBasis);
  return getPageCoordinate(lightPosition.div(getPageSize(level)));
});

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

export const EMPTY_PAGE_RANGE = [0xffffffff, 0xffffffff, 0, 0];
const boxCorner = new Vector3();

export const growPageRanges = (
  ranges: Uint32Array,
  offset: number,
  box: Box3,
  lightX: Vector3,
  lightY: Vector3,
) => {
  const { min, max } = box;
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
    const rangeOffset = offset + level * 4;
    const firstPageX = Math.floor(minimumX / pageSize) + SHADOW_PAGE_OFFSET;
    const firstPageY = Math.floor(minimumY / pageSize) + SHADOW_PAGE_OFFSET;
    const lastPageX = Math.floor(maximumX / pageSize) + SHADOW_PAGE_OFFSET;
    const lastPageY = Math.floor(maximumY / pageSize) + SHADOW_PAGE_OFFSET;
    ranges[rangeOffset] = Math.min(ranges[rangeOffset], firstPageX);
    ranges[rangeOffset + 1] = Math.min(ranges[rangeOffset + 1], firstPageY);
    ranges[rangeOffset + 2] = Math.max(ranges[rangeOffset + 2], lastPageX);
    ranges[rangeOffset + 3] = Math.max(ranges[rangeOffset + 3], lastPageY);
  }
};

const CAMERA_MOVE_EPSILON_SQUARED = 0.002 ** 2;
const CAMERA_TURN_DOT_THRESHOLD = 1 - Math.cos(0.0005 / 2);

export class ShadowClipmap {
  readonly frame = uniform(0, "uint");
  readonly pageGeneration = uniform(1, "uint");
  readonly cameraPosition = uniform(new Vector3());
  readonly projectionMatrixInverse = uniform(new Matrix4());
  readonly cameraWorldMatrix = uniform(new Matrix4());
  readonly lightBasis = {
    x: uniform(new Vector3(1, 0, 0)),
    y: uniform(new Vector3(0, 1, 0)),
  };
  readonly drawingBufferSize = new Vector2();
  private hasPageInvalidation = true;
  private cameraQuaternion = new Quaternion();
  private previous = {
    camera: undefined as Camera | undefined,
    cameraPosition: new Vector3(),
    cameraQuaternion: new Quaternion(),
    projectionMatrix: new Matrix4(),
    drawingBufferSize: new Vector2(),
    sunDirection: new Vector3(),
    resolutionBias: -1,
    softReceiverLevelBias: -1,
  };

  constructor(
    private readonly renderer: WebGPURenderer,
    readonly sunDirection: UniformNode<"vec3", Vector3>,
  ) {}

  setCamera(camera: Camera) {
    this.projectionMatrixInverse.value = camera.projectionMatrixInverse;
    this.cameraWorldMatrix.value = camera.matrixWorld;
  }

  beginFrame(camera: Camera, shadowDirection: Vector3) {
    const { previous, cameraPosition, cameraQuaternion, drawingBufferSize } =
      this;
    this.renderer.getDrawingBufferSize(drawingBufferSize);
    camera.getWorldPosition(cameraPosition.value);
    camera.getWorldQuaternion(cameraQuaternion);
    const hasCameraMoved =
      cameraPosition.value.distanceToSquared(previous.cameraPosition) >
      CAMERA_MOVE_EPSILON_SQUARED;
    const hasCameraTurned =
      1 - Math.abs(cameraQuaternion.dot(previous.cameraQuaternion)) >
      CAMERA_TURN_DOT_THRESHOLD;
    const hasViewChanged =
      camera !== previous.camera ||
      hasCameraMoved ||
      hasCameraTurned ||
      !previous.projectionMatrix.equals(camera.projectionMatrix) ||
      !previous.drawingBufferSize.equals(drawingBufferSize);
    const hasLevelBiasChanged =
      previous.resolutionBias !== shadowResolutionBias.value ||
      previous.softReceiverLevelBias !== shadowSoftReceiverLevelBias.value;
    const hasSunChanged = !previous.sunDirection.equals(shadowDirection);
    const hasFrameWrapped = this.frame.value === 0xffffffff;

    previous.camera = camera;
    if (hasViewChanged) {
      previous.cameraPosition.copy(cameraPosition.value);
      previous.cameraQuaternion.copy(cameraQuaternion);
    }
    previous.projectionMatrix.copy(camera.projectionMatrix);
    previous.drawingBufferSize.copy(drawingBufferSize);
    previous.resolutionBias = shadowResolutionBias.value;
    previous.softReceiverLevelBias = shadowSoftReceiverLevelBias.value;
    if (hasSunChanged) {
      previous.sunDirection.copy(shadowDirection);
      computeLightBasis(
        shadowDirection,
        this.lightBasis.x.value,
        this.lightBasis.y.value,
      );
    }
    this.frame.value = hasFrameWrapped ? 1 : this.frame.value + 1;
    if (hasSunChanged || hasFrameWrapped) this.invalidateAllPages();
    return { hasSunChanged, hasViewChanged, hasLevelBiasChanged };
  }

  invalidateAllPages() {
    this.pageGeneration.value = (this.pageGeneration.value + 1) >>> 0 || 1;
    this.hasPageInvalidation = true;
  }

  takePageInvalidation() {
    const hasPageInvalidation = this.hasPageInvalidation;
    this.hasPageInvalidation = false;
    return hasPageInvalidation;
  }
}
