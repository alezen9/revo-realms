import { Vector2 } from "three";
import type { Node, TextureNode } from "three/webgpu";
import {
  atomicLoad,
  atomicOr,
  Fn,
  globalId,
  If,
  Loop,
  uint,
  uniform,
  uvec2,
  vec2,
} from "three/tsl";
import { getReceiver, getReceiverDepth } from "../sampling/ShadowSampler";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_WORD_COUNT,
  SHADOW_PAGES_PER_WORD,
} from "../shadowConfig";
import {
  getFinestLevel,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  shadowClipmap,
} from "./ShadowClipmap";
import { createStorage } from "./ShadowPageCache";

const WORKGROUP_SIZE = 8;

export class ShadowPageRequests {
  // one bit per page, cleared by the page cache once read
  readonly bits = createStorage(SHADOW_PAGE_WORD_COUNT, "requests").toAtomic();
  readonly node;
  private readonly uSize = uniform(new Vector2(1, 1));
  private readonly dispatchSize = [1, 1, 1];

  constructor(private readonly depth: TextureNode) {
    this.node = this.requestSurfacePages()
      .computeKernel([WORKGROUP_SIZE, WORKGROUP_SIZE])
      .setName("Shadow page requests");
    this.node.dispatchSize = this.dispatchSize;
  }

  updateSize() {
    const { drawingBufferSize } = shadowClipmap;
    this.uSize.value.copy(drawingBufferSize);
    this.dispatchSize[0] = Math.ceil(drawingBufferSize.x / WORKGROUP_SIZE);
    this.dispatchSize[1] = Math.ceil(drawingBufferSize.y / WORKGROUP_SIZE);
  }

  requestPage = Fn<[key: Node<"uint">], void>(([key]) => {
    const word = this.bits.element(key.div(SHADOW_PAGES_PER_WORD));
    const page = uint(1).shiftLeft(key.mod(SHADOW_PAGES_PER_WORD)).toVar();
    If(atomicLoad(word).bitAnd(page).equal(0), () => {
      atomicOr(word, page);
    });
  }, "void");

  private requestSurfacePages = Fn(() => {
    const { uSize } = this;
    const pixel = uvec2(globalId.xy).toVar();
    const isInside = pixel.x
      .lessThan(uint(uSize.x))
      .and(pixel.y.lessThan(uint(uSize.y)));
    const depth = getReceiverDepth(this.depth, pixel).toVar();
    If(isInside.and(depth.lessThan(1)), () => {
      const uv = vec2(pixel).add(0.5).div(uSize);
      const receiver = getReceiver(uv, depth).toVar();
      const lightPosition = getLightPosition(receiver.xyz).toVar();
      const finestLevel = uint(getFinestLevel(receiver.w));
      Loop(
        { start: finestLevel, end: SHADOW_LEVEL_COUNT, type: "uint" },
        ({ i }) => {
          const level = i.toVar();
          const coordinate = getPageCoordinate(lightPosition, level);
          this.requestPage(getPageKey(coordinate, level));
        },
      );
    });
  });
}
