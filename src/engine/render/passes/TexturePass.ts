import { HalfFloatType } from "three";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type TextureNode,
} from "three/webgpu";
import { texture } from "three/tsl";
import { renderDevice } from "../RenderDevice";

export class TexturePass {
  readonly output: TextureNode;
  readonly renderTarget: RenderTarget;
  private readonly quad: QuadMesh;

  constructor(
    name: string,
    color: Node<"vec4">,
    private readonly resolutionScale = 1,
  ) {
    const material = new NodeMaterial();
    material.name = name;
    material.fragmentNode = color;
    this.quad = new QuadMesh(material);
    this.quad.name = name;

    this.renderTarget = new RenderTarget(1, 1, {
      type: HalfFloatType,
      depthBuffer: false,
    });
    this.renderTarget.texture.name = name;
    this.output = texture(this.renderTarget.texture);
  }

  render() {
    const width = Math.floor(
      renderDevice.sizeInPixels.x * this.resolutionScale,
    );
    const height = Math.floor(
      renderDevice.sizeInPixels.y * this.resolutionScale,
    );
    this.renderTarget.setSize(width, height);
    renderDevice.renderer.setRenderTarget(this.renderTarget);
    this.quad.render(renderDevice.renderer);
  }
}
