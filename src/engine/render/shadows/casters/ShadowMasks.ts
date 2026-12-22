import { LinearMipmapLinearFilter, RedFormat } from "three";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
import { context, float, Fn, screenUV, step, texture, vec4 } from "three/tsl";

export const SHADOW_MASK_SIZE = 1024;
// an array texture needs two layers to bind as one
const MIN_LAYER_COUNT = 2;

type ShadowMask = {
  opacityNode: Node;
  alphaTest: number;
  quad: QuadMesh;
};

// one layer per opacity
// 1 -> solid, 0 -> hole, and in the smaller mips how much of a texel is solid
export class ShadowMasks {
  private readonly masks: ShadowMask[] = [];
  private readonly target = new RenderTarget(
    SHADOW_MASK_SIZE,
    SHADOW_MASK_SIZE,
    {
      depth: MIN_LAYER_COUNT,
      format: RedFormat,
      minFilter: LinearMipmapLinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    },
  );
  private readonly solidity = texture(this.target.texture);
  private bakedCount = 0;

  constructor() {
    this.target.texture.name = "Shadow masks";
  }

  // 0 -> fully solid
  getMaskId(material: NodeMaterial) {
    const { opacityNode, alphaTest } = material;
    if (!opacityNode || !alphaTest) return 0;
    const index = this.masks.findIndex(
      (mask) =>
        mask.opacityNode === opacityNode && mask.alphaTest === alphaTest,
    );
    if (index >= 0) return index + 1;
    const quad = createMaskQuad(opacityNode, alphaTest);
    this.masks.push({ opacityNode, alphaTest, quad });
    return this.masks.length;
  }

  bake(renderer: WebGPURenderer) {
    const { masks, target } = this;
    if (this.bakedCount === masks.length) return;
    this.bakedCount = masks.length;
    const layerCount = Math.max(masks.length, MIN_LAYER_COUNT);
    target.setSize(SHADOW_MASK_SIZE, SHADOW_MASK_SIZE, layerCount);
    const previousTarget = renderer.getRenderTarget();
    for (let layer = 0; layer < masks.length; layer++) {
      renderer.setRenderTarget(target, layer);
      masks[layer].quad.render(renderer);
    }
    renderer.setRenderTarget(previousTarget);
  }

  // mip: 0 -> a texel of the mask, each next one is twice as wide
  sample = Fn<
    [maskId: Node<"uint">, uv: Node<"vec2">, mip: Node<"float">],
    Node<"float">
  >(([maskId, uv, mip]) => {
    const layer = maskId.sub(1);
    return this.solidity.sample(uv).depth(layer).level(mip).r;
  });
}

const createMaskQuad = (opacityNode: Node, alphaTest: number) => {
  const maskContext = { forceUVContext: true, getUV: () => screenUV };
  const opacity = context(opacityNode, maskContext);
  const material = new NodeMaterial();
  material.name = "Shadow mask";
  material.fragmentNode = drawMask(opacity, float(alphaTest));
  return new QuadMesh(material);
};

const drawMask = Fn<[opacity: Node, threshold: Node<"float">], Node<"vec4">>(
  ([opacity, threshold]) => {
    const alpha = float(0).toVar();
    alpha.assign(opacity);
    return vec4(step(threshold, alpha));
  },
);

export const shadowMasks = new ShadowMasks();
