import { type Camera, Frustum, Matrix4, Mesh, type Scene } from "three";
import {
  type Node,
  NodeFrame,
  type PassNode,
  type Renderer,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import { Fn, mix, pass, screenUV, texture, vec4 } from "three/tsl";

export class WaterPass {
  readonly output: TextureNode;
  private passNode: PassNode;
  private frame = new NodeFrame();
  private frustum = new Frustum();
  private projectionView = new Matrix4();

  constructor(
    renderer: WebGPURenderer,
    private scene: Scene,
    camera: Camera,
  ) {
    this.passNode = pass(scene, camera, { samples: 0, depthBuffer: false });
    this.passNode.name = "Water";
    this.output = texture(this.passNode.getTexture("output"));
    this.frame.renderer = renderer;
  }

  setCamera(camera: Camera) {
    this.passNode.camera = camera;
    this.passNode.needsUpdate = true;
  }

  hasVisibleSurface() {
    const { camera } = this.passNode;
    camera.updateWorldMatrix(true, false);
    this.projectionView.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    this.frustum.setFromProjectionMatrix(
      this.projectionView,
      camera.coordinateSystem,
      camera.reversedDepth,
    );
    return this.scene.children.some(
      (object) =>
        object instanceof Mesh &&
        object.visible &&
        (!object.frustumCulled || this.frustum.intersectsObject(object)),
    );
  }

  apply = Fn<[sceneColor: TextureNode], Node<"vec4">>(([sceneColor]) => {
    const water = this.output.sample(screenUV);
    return mix(sceneColor.sample(screenUV), vec4(water.rgb, 1), water.a);
  });

  compileAsync(renderer: Renderer) {
    return this.passNode.compileAsync(renderer);
  }

  render() {
    this.passNode.updateBefore(this.frame);
  }

  dispose() {
    this.passNode.dispose();
  }
}
