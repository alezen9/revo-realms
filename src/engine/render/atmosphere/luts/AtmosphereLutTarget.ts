import { HalfFloatType } from "three";
import { texture } from "three/tsl";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";

export class AtmosphereLutTarget {
  private readonly target: RenderTarget;
  private readonly material = new NodeMaterial();
  private readonly quad: QuadMesh;
  readonly texture;

  constructor(
    name: string,
    width: number,
    height: number,
    color: Node<"vec4">,
  ) {
    this.target = new RenderTarget(width, height, {
      type: HalfFloatType,
      depthBuffer: false,
    });
    this.target.texture.name = name;
    this.target.texture.generateMipmaps = false;
    const { material } = this;
    material.name = name;
    material.toneMapped = false;
    material.depthTest = false;
    material.depthWrite = false;
    material.fragmentNode = color;
    this.quad = new QuadMesh(material);
    this.quad.name = name;
    this.texture = texture(this.target.texture);
  }

  render(renderer: WebGPURenderer) {
    const target = renderer.getRenderTarget();
    const mrt = renderer.getMRT();
    try {
      renderer.setMRT(null);
      renderer.setRenderTarget(this.target);
      this.quad.render(renderer);
    } finally {
      renderer.setRenderTarget(target);
      renderer.setMRT(mrt);
    }
  }

  dispose() {
    this.material.dispose();
    this.target.dispose();
  }
}
