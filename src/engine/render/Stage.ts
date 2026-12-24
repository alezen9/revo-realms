import {
  Frustum,
  PerspectiveCamera,
  Scene,
  Matrix4,
  type Object3D,
  type Sphere,
  Vector3,
  Vector4,
} from "three";
import { uniform, uniformArray } from "three/tsl";
import { eventBus } from "../events/EventBus";
import type { Sizes } from "./RenderDevice";

export class Stage {
  mainScene = new Scene();
  waterScene = new Scene();
  weatherScene = new Scene();
  mainCamera: PerspectiveCamera;
  currentCamera: PerspectiveCamera;
  readonly uMainCameraFx = uniform(1);
  readonly uMainCameraFy = uniform(1);
  readonly uMainCameraViewProjection = uniform(new Matrix4());
  readonly uMainCameraPosition = uniform(new Vector3());
  // xyz is the plane normal and w its constant, in world space
  private frustumPlanes = Array.from({ length: 6 }, () => new Vector4());
  readonly uMainCameraFrustumPlanes = uniformArray<"vec4">(
    this.frustumPlanes,
    "vec4",
  );
  readonly uCurrentCameraPosition = uniform(new Vector3());
  readonly uCurrentCameraProjectionInverse = uniform(new Matrix4());
  readonly uCurrentCameraWorldMatrix = uniform(new Matrix4());
  private frustum = new Frustum();

  constructor() {
    const aspect = window.innerWidth / window.innerHeight;
    const camera = new PerspectiveCamera(45, aspect, 0.5, 150);
    camera.position.set(0, 5, 10);
    this.mainScene.add(camera);
    this.mainCamera = camera;
    this.currentCamera = camera;
    this.mainScene.name = "Main scene";
    this.waterScene.name = "Water";
    this.weatherScene.name = "Weather";
    this.syncCameraUniforms();
    eventBus.on("engine-render-target-resize", this.onResize);
  }

  private onResize = ({ aspect }: Sizes) => {
    this.mainCamera.aspect = aspect;
    this.mainCamera.updateProjectionMatrix();
    this.syncCameraUniforms();
  };

  get scenes() {
    return [this.mainScene, this.waterScene, this.weatherScene];
  }

  syncCameraUniforms() {
    const { mainCamera, currentCamera } = this;
    mainCamera.updateMatrixWorld();
    const { projectionMatrix, matrixWorldInverse, position } = mainCamera;
    this.uMainCameraPosition.value.copy(position);
    this.uMainCameraFx.value = projectionMatrix.elements[0];
    this.uMainCameraFy.value = projectionMatrix.elements[5];
    this.uMainCameraViewProjection.value.multiplyMatrices(
      projectionMatrix,
      matrixWorldInverse,
    );
    this.frustum.setFromProjectionMatrix(
      this.uMainCameraViewProjection.value,
      mainCamera.coordinateSystem,
      mainCamera.reversedDepth,
    );
    this.frustum.planes.forEach(({ normal, constant }, index) => {
      this.frustumPlanes[index].set(normal.x, normal.y, normal.z, constant);
    });
    currentCamera.updateMatrixWorld();
    const { matrixWorld, projectionMatrixInverse } = currentCamera;
    this.uCurrentCameraPosition.value.setFromMatrixPosition(matrixWorld);
    this.uCurrentCameraProjectionInverse.value.copy(projectionMatrixInverse);
    this.uCurrentCameraWorldMatrix.value.copy(matrixWorld);
  }

  isInMainCameraFrustum(object: Object3D | Sphere) {
    if ("isObject3D" in object) return this.frustum.intersectsObject(object);
    return this.frustum.intersectsSphere(object);
  }
}

export const stage = new Stage();
