import { type Camera, Frustum, Matrix4, Mesh, type Scene } from "three";
import { NodeFrame, type PassNode, type TextureNode } from "three/webgpu";
import { pass, texture } from "three/tsl";
import { graphics } from "../Graphics";
import { stage } from "../scene/Stage";

export class WaterPass {
  readonly output: TextureNode;
  private readonly passNode: PassNode;
  private readonly frame = new NodeFrame();
  private readonly frustum = new Frustum();
  private readonly projectionView = new Matrix4();

  constructor(private readonly scene: Scene) {
    this.passNode = pass(scene, stage.renderCamera, {
      samples: 0,
      depthBuffer: false,
    });
    this.passNode.name = "Water";
    this.output = texture(this.passNode.getTexture("output"));
    this.frame.renderer = graphics.renderer;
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

  compileAsync() {
    return this.passNode.compileAsync(graphics.renderer);
  }

  render() {
    this.passNode.updateBefore(this.frame);
  }

  dispose() {
    this.passNode.dispose();
  }
}
