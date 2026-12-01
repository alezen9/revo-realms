import {
  Box2,
  HalfFloatType,
  Matrix4,
  OrthographicCamera,
  RedFormat,
  RenderTarget,
  Vector2,
  Vector3,
  type DataTexture,
  type PerspectiveCamera,
  type Scene,
} from "three";
import {
  float,
  mix,
  mrt,
  positionWorld,
  screenSize,
  screenUV,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { MeshBasicNodeMaterial, type WebGPURenderer } from "three/webgpu";

const WIDTH = 2048;
const DEPTH = 1024;
const TOP_HEIGHT = 500;
const BOTTOM_HEIGHT = -500;
const OCCLUDER_HEIGHT_ABOVE_TERRAIN = 30;
const SNAP_METERS = 4;
const YAW_STEP = Math.PI / 12;
const REFRESH_INTERVAL_MS = 200;
const DEBUG_VIEW_DEPTH = 20;
const DEBUG_FOOTPRINT_COLOR = vec3(1, 0.85, 0.1);
const FRUSTUM_EDGES = [
  [0, 1],
  [1, 3],
  [3, 2],
  [2, 0],
  [4, 5],
  [5, 7],
  [7, 6],
  [6, 4],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
];

export class SurfaceHeightPass {
  private renderer: WebGPURenderer;
  private mainScene: Scene;
  private waterScene: Scene;
  private heightmap: DataTexture;
  private camera = new OrthographicCamera();
  private target = new RenderTarget(WIDTH, DEPTH, {
    type: HalfFloatType,
    format: RedFormat,
  });
  private heightOutput = mrt({ surfaceHeight: vec4(positionWorld.y, 0, 0, 1) });
  // the lake material discards against the player camera depth
  private lakeMaterial = new MeshBasicNodeMaterial();
  private uCenter = uniform(new Vector2());
  private uRight = uniform(new Vector2(1, 0));
  private uForward = uniform(new Vector2(0, -1));
  private uHalfSize = uniform(new Vector2(1, 1));
  private uViewHeight = uniform(0);
  private uViewProjection = uniform(new Matrix4());
  private corners = Array.from({ length: 8 }, () => new Vector3());
  private viewMin = new Vector2();
  private viewMax = new Vector2();
  private viewDirection = new Vector3();
  private edgePoint = new Vector3();
  private windowPoint = new Vector2();
  private footprint = new Box2();
  private renderedWindow = new Box2();
  private renderedYawStep = 0;
  private lastRenderTime = -Infinity;

  constructor(
    renderer: WebGPURenderer,
    mainScene: Scene,
    waterScene: Scene,
    heightmap: DataTexture,
  ) {
    this.renderer = renderer;
    this.mainScene = mainScene;
    this.waterScene = waterScene;
    this.heightmap = heightmap;
    this.target.texture.name = "surfaceHeight";
    this.camera.rotation.order = "YXZ";
    this.camera.near = 0;
    this.camera.far = TOP_HEIGHT - BOTTOM_HEIGHT;
  }

  render(viewCamera: PerspectiveCamera) {
    viewCamera.updateWorldMatrix(true, false);
    const { projectionMatrix, matrixWorldInverse, position } = viewCamera;
    this.uViewHeight.value = position.y;
    this.uViewProjection.value.multiplyMatrices(
      projectionMatrix,
      matrixWorldInverse,
    );

    const yawStep = this.fitFootprint(viewCamera);
    const now = performance.now();
    const hasWindowMoved =
      yawStep !== this.renderedYawStep ||
      !this.footprint.equals(this.renderedWindow);
    const isStale = now - this.lastRenderTime >= REFRESH_INTERVAL_MS;
    if (!hasWindowMoved && !isStale) return;

    this.renderedYawStep = yawStep;
    this.renderedWindow.copy(this.footprint);
    this.lastRenderTime = now;
    this.placeCamera(yawStep);
    this.renderScenes();
  }

  sampleDebugView() {
    const { uCenter, uRight, uForward, uHalfSize } = this;
    const windowSize = uHalfSize.mul(2);
    const screenFit = screenSize.div(windowSize);
    const scale = screenFit.x.min(screenFit.y);
    const fittedSize = windowSize.mul(scale);
    const screenOffset = screenUV.sub(0.5).mul(screenSize);
    const surfaceUv = screenOffset.div(fittedSize).add(0.5);
    const isPastStart = surfaceUv.greaterThanEqual(vec2(0)).all();
    const isBeforeEnd = surfaceUv.lessThanEqual(vec2(1)).all();
    const isInside = isPastStart.and(isBeforeEnd);

    const height = texture(this.target.texture, surfaceUv).r;
    const depth = this.uViewHeight.sub(height);
    const depthRatio = depth.div(DEBUG_VIEW_DEPTH);
    const brightness = float(1).sub(depthRatio).clamp();

    const ndcX = surfaceUv.x.mul(2).sub(1);
    const flippedV = surfaceUv.y.mul(2);
    const ndcY = float(1).sub(flippedV);
    const acrossDistance = ndcX.mul(uHalfSize.x);
    const alongDistance = ndcY.mul(uHalfSize.y);
    const across = uRight.mul(acrossDistance);
    const along = uForward.mul(alongDistance);
    const worldXZ = uCenter.add(across).add(along);
    const world = vec4(worldXZ.x, height, worldXZ.y, 1);
    const clip = this.uViewProjection.mul(world);
    const viewNdc = clip.xy.div(clip.w).abs();
    const isInFront = clip.w.greaterThan(0);
    const isOnScreen = viewNdc.lessThanEqual(vec2(1)).all();
    const isSeen = isInFront.and(isOnScreen);
    const footprintBlend = float(isSeen).mul(0.45);
    const grey = vec3(brightness);
    const footprintColor = DEBUG_FOOTPRINT_COLOR.mul(brightness);
    const color = mix(grey, footprintColor, footprintBlend);
    return isInside.select(color, vec3(0));
  }

  private fitFootprint(viewCamera: PerspectiveCamera) {
    const { corners, viewMin, viewMax, viewDirection, footprint } = this;
    const { near, far, matrixWorld } = viewCamera;
    let cornerIndex = 0;
    for (const distance of [near, far]) {
      viewCamera.getViewBounds(distance, viewMin, viewMax);
      for (const x of [viewMin.x, viewMax.x]) {
        for (const y of [viewMin.y, viewMax.y]) {
          corners[cornerIndex].set(x, y, -distance).applyMatrix4(matrixWorld);
          cornerIndex++;
        }
      }
    }

    viewCamera.getWorldDirection(viewDirection);
    const viewYaw = Math.atan2(-viewDirection.x, -viewDirection.z);
    const yawStep = Math.round(viewYaw / YAW_STEP);
    const yaw = yawStep * YAW_STEP;
    this.uRight.value.set(Math.cos(yaw), -Math.sin(yaw));
    this.uForward.value.set(-Math.sin(yaw), -Math.cos(yaw));

    const { min, max } = this.heightmap.userData;
    const occluderTop = max + OCCLUDER_HEIGHT_ABOVE_TERRAIN;
    footprint.makeEmpty();
    for (const [start, end] of FRUSTUM_EDGES)
      this.addClippedEdge(corners[start], corners[end], min, occluderTop);

    footprint.min.divideScalar(SNAP_METERS).floor().multiplyScalar(SNAP_METERS);
    footprint.max.divideScalar(SNAP_METERS).ceil().multiplyScalar(SNAP_METERS);
    return yawStep;
  }

  private addClippedEdge(
    start: Vector3,
    end: Vector3,
    bottom: number,
    top: number,
  ) {
    // a level edge divides by zero, the infinities still clip it correctly
    const rise = end.y - start.y;
    const bottomCrossing = (bottom - start.y) / rise;
    const topCrossing = (top - start.y) / rise;
    const firstCrossing = Math.min(bottomCrossing, topCrossing);
    const lastCrossing = Math.max(bottomCrossing, topCrossing);
    const enter = Math.max(0, firstCrossing);
    const exit = Math.min(1, lastCrossing);
    if (enter > exit) return;
    this.addFootprintPoint(start, end, enter);
    this.addFootprintPoint(start, end, exit);
  }

  private addFootprintPoint(start: Vector3, end: Vector3, progress: number) {
    const { edgePoint, windowPoint } = this;
    const right = this.uRight.value;
    const forward = this.uForward.value;
    edgePoint.lerpVectors(start, end, progress);
    const across = edgePoint.x * right.x + edgePoint.z * right.y;
    const along = edgePoint.x * forward.x + edgePoint.z * forward.y;
    windowPoint.set(across, along);
    this.footprint.expandByPoint(windowPoint);
  }

  private placeCamera(yawStep: number) {
    const { camera, footprint } = this;
    const right = this.uRight.value;
    const forward = this.uForward.value;
    const halfSize = this.uHalfSize.value;
    footprint.getSize(halfSize).multiplyScalar(0.5);
    const { x: across, y: along } = footprint.getCenter(this.windowPoint);
    const centerX = right.x * across + forward.x * along;
    const centerZ = right.y * across + forward.y * along;
    this.uCenter.value.set(centerX, centerZ);
    camera.left = -halfSize.x;
    camera.right = halfSize.x;
    camera.top = halfSize.y;
    camera.bottom = -halfSize.y;
    camera.position.set(centerX, TOP_HEIGHT, centerZ);
    camera.rotation.set(-Math.PI / 2, yawStep * YAW_STEP, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  private renderScenes() {
    const { renderer } = this;
    const currentRenderTarget = renderer.getRenderTarget();
    const currentMRT = renderer.getMRT();
    const currentAutoClear = renderer.autoClear;
    const currentTransparent = renderer.transparent;
    renderer.setRenderTarget(this.target);
    renderer.setMRT(this.heightOutput);
    // transparent meshes are effects like wind streaks and fire, not surfaces
    // rain lands on; the lake is the one exception and renders after
    renderer.transparent = false;
    renderer.render(this.mainScene, this.camera);
    renderer.autoClear = false;
    renderer.transparent = true;
    this.waterScene.overrideMaterial = this.lakeMaterial;
    renderer.render(this.waterScene, this.camera);
    this.waterScene.overrideMaterial = null;
    renderer.setRenderTarget(currentRenderTarget);
    renderer.setMRT(currentMRT);
    renderer.autoClear = currentAutoClear;
    renderer.transparent = currentTransparent;
  }
}
