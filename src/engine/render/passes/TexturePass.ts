import { HalfFloatType, Vector2 } from "three";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type TextureNode,
} from "three/webgpu";
import { texture } from "three/tsl";
import { renderDevice } from "../RenderDevice";

type TexturePassOptions = {
  scale?: number;
  renderTarget?: RenderTarget;
};

export class TexturePass {
  readonly output: TextureNode;
  readonly renderTarget: RenderTarget;
  readonly size = new Vector2(1, 1);
  private readonly scale: number;
  private readonly hasOwnRenderTarget: boolean;
  private readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);
  private readonly drawingBufferSize = new Vector2();

  constructor(
    name: string,
    color: Node<"vec4">,
    { scale = 1, renderTarget }: TexturePassOptions = {},
  ) {
    this.scale = scale;
    this.hasOwnRenderTarget = !renderTarget;
    this.renderTarget =
      renderTarget ??
      new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
    this.renderTarget.texture.name = name;
    this.material.name = name;
    this.material.fragmentNode = color;
    this.quad.name = name;
    this.output = texture(this.renderTarget.texture);
  }

  render() {
    const { renderer } = renderDevice;
    renderer.getDrawingBufferSize(this.drawingBufferSize);
    const width = Math.floor(this.drawingBufferSize.x * this.scale);
    const height = Math.floor(this.drawingBufferSize.y * this.scale);
    this.size.set(Math.max(1, width), Math.max(1, height));
    this.renderTarget.setSize(this.size.x, this.size.y);
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(this.renderTarget);
    this.quad.render(renderer);
    renderer.setRenderTarget(previousRenderTarget);
  }

  warmup() {
    this.render();
  }

  dispose() {
    this.material.dispose();
    if (this.hasOwnRenderTarget) this.renderTarget.dispose();
  }
}
