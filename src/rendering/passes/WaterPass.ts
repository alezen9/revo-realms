import { Frustum, Matrix4, Mesh } from "three";
import { NodeFrame, type PassNode, type TextureNode } from "three/webgpu";
import { pass, texture } from "three/tsl";
import { stage } from "../scene/Stage";
import { renderDevice } from "../RenderDevice";

export class WaterPass {
  readonly output: TextureNode;
  private readonly passNode: PassNode;
  private readonly frame = new NodeFrame();
  private readonly frustum = new Frustum();
  private readonly projectionView = new Matrix4();

  constructor() {
    this.passNode = pass(stage.waterScene, stage.renderCamera, {
      samples: 0,
      depthBuffer: false,
    });
    this.passNode.name = "Water";
    this.output = texture(this.passNode.getTexture("output"));
    this.frame.renderer = renderDevice.renderer;
  }

  hasVisibleSurface() {
    const camera = stage.renderCamera;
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
    return stage.waterScene.children.some(
      (object) =>
        object instanceof Mesh &&
        object.visible &&
        (!object.frustumCulled || this.frustum.intersectsObject(object)),
    );
  }

  warmup() {
    return this.passNode.compileAsync(renderDevice.renderer);
  }

  render() {
    const camera = stage.renderCamera;
    if (this.passNode.camera !== camera) {
      this.passNode.camera = camera;
      this.passNode.needsUpdate = true;
    }
    this.passNode.updateBefore(this.frame);
  }

  dispose() {
    this.passNode.dispose();
  }
}
