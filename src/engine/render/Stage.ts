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
import { eventBus } from "../../app/EventBus";
import type { Sizes } from "./RenderDevice";

export class Stage {
  mainScene = new Scene();
  waterScene = new Scene();
  rainScene = new Scene();
  playerCamera: PerspectiveCamera;
  renderCamera: PerspectiveCamera;
  readonly uFx = uniform(1);
  readonly uFy = uniform(1);
  readonly uCameraMatrix = uniform(new Matrix4());
  readonly uPlayerCameraPosition = uniform(new Vector3());
  // xyz is the plane normal and w its constant, in world space
  private frustumPlanes = Array.from({ length: 6 }, () => new Vector4());
  readonly uFrustumPlanes = uniformArray<"vec4">(this.frustumPlanes, "vec4");
  private frustum = new Frustum();

  constructor() {
    const aspect = window.innerWidth / window.innerHeight;
    const camera = new PerspectiveCamera(45, aspect, 0.5, 150);
    camera.position.set(0, 5, 10);
    this.mainScene.add(camera);
    this.playerCamera = camera;
    this.renderCamera = camera;
    eventBus.on("engine-render-target-resize", this.onResize);
  }

  private onResize = ({ aspect }: Sizes) => {
    this.playerCamera.aspect = aspect;
    this.playerCamera.updateProjectionMatrix();
    this.syncPlayerCameraUniforms();
  };

  get scenes() {
    return [this.mainScene, this.waterScene];
  }

  syncPlayerCameraUniforms() {
    this.playerCamera.updateMatrixWorld();
    const { projectionMatrix, matrixWorldInverse, position } =
      this.playerCamera;
    this.uPlayerCameraPosition.value.copy(position);
    this.uFx.value = projectionMatrix.elements[0];
    this.uFy.value = projectionMatrix.elements[5];
    this.uCameraMatrix.value.multiplyMatrices(
      projectionMatrix,
      matrixWorldInverse,
    );
    this.frustum.setFromProjectionMatrix(
      this.uCameraMatrix.value,
      this.playerCamera.coordinateSystem,
      this.playerCamera.reversedDepth,
    );
    this.frustum.planes.forEach(({ normal, constant }, index) => {
      this.frustumPlanes[index].set(normal.x, normal.y, normal.z, constant);
    });
  }

  isInPlayerFrustum(object: Object3D | Sphere) {
    if ("isObject3D" in object) return this.frustum.intersectsObject(object);
    return this.frustum.intersectsSphere(object);
  }
}

export const stage = new Stage();
