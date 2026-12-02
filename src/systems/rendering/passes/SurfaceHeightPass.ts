import {
  Box2,
  HalfFloatType,
  Matrix4,
  OrthographicCamera,
  RedFormat,
  RenderTarget,
  UnsignedByteType,
  Vector2,
  Vector3,
  type DataTexture,
  type Object3D,
  type PerspectiveCamera,
  type Scene,
} from "three";
import {
  float,
  ivec2,
  mix,
  mrt,
  positionWorld,
  screenSize,
  screenUV,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  MeshBasicNodeMaterial,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";

const WIDTH = 2048;
const DEPTH = 1024;
const TOP_HEIGHT = 500;
const BOTTOM_HEIGHT = -500;
const OCCLUDER_HEIGHT_ABOVE_TERRAIN = 30;
const SNAP_METERS = 4;
const YAW_STEP = Math.PI / 12;
const REFRESH_INTERVAL_MS = 200;
const DEBUG_VIEW_DEPTH = 20;
const SHELTER_START_IN_METERS = 0.3;
const SCENE_LAYER = 0;
const ACTOR_LAYER = 1;
const SHELTER_FULL_IN_METERS = 1;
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
    count: 2,
  });
  private heightOutput = mrt({
    surfaceHeight: vec4(positionWorld.y, 0, 0, 1),
    surfaceSplash: vec4(1),
  });
  // scene materials read this copy because the live target is their attachment here
  private exposureTarget = new RenderTarget(WIDTH, DEPTH, {
    type: HalfFloatType,
    format: RedFormat,
    depthBuffer: false,
  });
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
  private isRequested = false;
  private actors: Object3D[] = [];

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
    const [heightTexture, splashTexture] = this.target.textures;
    heightTexture.name = "surfaceHeight";
    splashTexture.name = "surfaceSplash";
    splashTexture.type = UnsignedByteType;
    renderer.initRenderTarget(this.target);
    this.exposureTarget.texture.name = "surfaceExposureHeight";
    renderer.initRenderTarget(this.exposureTarget);
    this.camera.rotation.order = "YXZ";
    this.camera.near = 0;
    this.camera.far = TOP_HEIGHT - BOTTOM_HEIGHT;
  }

  registerActor(actor: Object3D) {
    actor.traverse((child) => child.layers.enable(ACTOR_LAYER));
    this.actors.push(actor);
  }

  request() {
    this.isRequested = true;
  }

  render(viewCamera: PerspectiveCamera) {
    if (!this.isRequested) return;
    this.isRequested = false;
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

  sampleSurface(worldXZ: Node<"vec2">) {
    const { texel, isInside } = this.locateTexel(worldXZ);
    const [heightTexture, splashTexture] = this.target.textures;
    const height = texture(heightTexture).load(texel).r;
    const splash = texture(splashTexture).load(texel).r;
    return { height, splash, isInside };
  }

  sampleSkyExposure(worldPosition: Node<"vec3">) {
    const { texel, isInside } = this.locateTexel(worldPosition.xz);
    const exposureTexture = texture(this.exposureTarget.texture);
    const surfaceHeight = exposureTexture.load(texel).r;
    const coverAbove = surfaceHeight.sub(worldPosition.y);
    const shelter = smoothstep(
      SHELTER_START_IN_METERS,
      SHELTER_FULL_IN_METERS,
      coverAbove,
    );
    const knownShelter = shelter.mul(float(isInside));
    return float(1).sub(knownShelter);
  }

  private locateTexel(worldXZ: Node<"vec2">) {
    const { uCenter, uRight, uForward, uHalfSize } = this;
    const offset = worldXZ.sub(uCenter);
    const across = offset.dot(uRight);
    const along = offset.dot(uForward);
    const ndcX = across.div(uHalfSize.x);
    const ndcY = along.div(uHalfSize.y);
    const ndc = vec2(ndcX, ndcY);
    const isInside = ndc.abs().lessThanEqual(vec2(1)).all();
    const u = ndcX.mul(0.5).add(0.5);
    const halfNdcY = ndcY.mul(0.5);
    const v = float(0.5).sub(halfNdcY);
    const texelPosition = vec2(u, v).mul(vec2(WIDTH, DEPTH));
    const lastTexel = vec2(WIDTH - 1, DEPTH - 1);
    const clampedPosition = texelPosition.clamp(vec2(0), lastTexel);
    const texel = ivec2(clampedPosition);
    return { texel, isInside };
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
    const cosine = Math.cos(yaw);
    const sine = Math.sin(yaw);
    this.uRight.value.set(cosine, -sine);
    this.uForward.value.set(-sine, -cosine);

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
    this.setActorsVisible(false);
    renderer.render(this.mainScene, this.camera);
    this.setActorsVisible(true);
    renderer.autoClear = false;
    renderer.transparent = true;
    this.waterScene.overrideMaterial = this.lakeMaterial;
    renderer.render(this.waterScene, this.camera);
    this.waterScene.overrideMaterial = null;
    // moving actors stop rain but never shelter the ground in the copy
    const [heightTexture] = this.target.textures;
    renderer.copyTextureToTexture(heightTexture, this.exposureTarget.texture);
    renderer.transparent = false;
    this.camera.layers.set(ACTOR_LAYER);
    renderer.render(this.mainScene, this.camera);
    this.camera.layers.set(SCENE_LAYER);
    renderer.setRenderTarget(currentRenderTarget);
    renderer.setMRT(currentMRT);
    renderer.autoClear = currentAutoClear;
    renderer.transparent = currentTransparent;
  }

  private setActorsVisible(isVisible: boolean) {
    for (const actor of this.actors) actor.visible = isVisible;
  }
}
