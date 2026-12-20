import { Vector2 } from "three";
import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
  type StorageBufferNode,
  type TextureNode,
} from "three/webgpu";
import {
  atomicLoad,
  atomicOr,
  atomicStore,
  Fn,
  getViewPosition,
  globalId,
  If,
  instanceIndex,
  Loop,
  storage,
  uint,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { stage } from "../../Stage";
import type { ShadowCasterChanges } from "../raster/ShadowRasterizer";
import { getReceiverDepth } from "../sampling/ShadowSampler";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_MAX_RADIUS_TEXELS,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_SEARCH_LEVEL,
} from "../shadowConfig";
import {
  getBlendedReceiverLevel,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageSize,
  getRectangleArea,
  getWindowCenter,
  getWindowRectangle,
  isPageInWindow,
  shadowClipmap,
  type ShadowView,
} from "./ShadowClipmap";

const REQUEST_PIXEL_STRIDE = 2;
const REQUEST_WORKGROUP_SIZE = 8;
// the stride leaves pixels unread, the margin covers their pages
const REQUEST_MARGIN_TEXELS = SHADOW_MAX_RADIUS_TEXELS + 2;
export const PAGE_WORD_COUNT = SHADOW_PAGE_COUNT / 32;

export class ShadowPageRequests {
  // one bit per virtual page a visible pixel needs
  readonly bits = createPageBits("Shadow page requests");
  // one bit per needed page a dynamic caster overlaps
  readonly dynamicBits = createPageBits("Shadow dynamic pages");
  private readonly resetNode = resetPageBits(this.bits)
    .compute(PAGE_WORD_COUNT)
    .setName("Shadow request reset");
  readonly dynamicResetNode = resetPageBits(this.dynamicBits)
    .compute(PAGE_WORD_COUNT)
    .setName("Shadow dynamic page reset");
  private readonly requestNode;
  private readonly uSize = uniform(new Vector2(1, 1));
  private readonly dispatchSize = [1, 1, 1];

  constructor(private readonly depth: TextureNode) {
    this.requestNode = this.requestVisiblePages()
      .computeKernel([REQUEST_WORKGROUP_SIZE, REQUEST_WORKGROUP_SIZE])
      .setName("Shadow page requests");
    this.requestNode.dispatchSize = this.dispatchSize;
  }

  collect(
    nodes: ComputeNode[],
    view: ShadowView,
    casters: ShadowCasterChanges,
  ) {
    const shouldRequestPages =
      view.hasViewChanged ||
      view.hasSunChanged ||
      view.hasLevelBiasChanged ||
      view.hasSkippedFrame ||
      casters.hasTopologyChanged ||
      casters.hasStaticMoved;
    if (!shouldRequestPages) return false;

    const { drawingBufferSize } = shadowClipmap;
    this.uSize.value.copy(drawingBufferSize);
    const groupSpan = REQUEST_WORKGROUP_SIZE * REQUEST_PIXEL_STRIDE;
    const columns = Math.ceil(drawingBufferSize.x / groupSpan);
    const rows = Math.ceil(drawingBufferSize.y / groupSpan);
    this.dispatchSize[0] = Math.max(1, columns);
    this.dispatchSize[1] = Math.max(1, rows);
    nodes.push(this.resetNode, this.requestNode);
    return true;
  }

  markDynamicPages = Fn<[bounds: Node<"vec4">], void>(([bounds]) => {
    Loop({ start: 0, end: SHADOW_LEVEL_COUNT, type: "uint" }, ({ i }) => {
      const level = i.toVar();
      const rectangle = getWindowRectangle(bounds, level).toVar();
      const width = rectangle.z.sub(rectangle.x).add(1).toVar();
      const pageCount = getRectangleArea(rectangle);
      Loop({ start: 0, end: pageCount, type: "uint" }, ({ i: page }) => {
        const offset = uvec2(page.mod(width), page.div(width));
        const coordinate = rectangle.xy.add(offset);
        const key = getPageKey(level, coordinate).toVar();
        If(hasPageBit(this.bits, key), () => {
          setPageBit(this.dynamicBits, key);
        });
      });
    });
  }, "void");

  private requestVisiblePages = Fn(() => {
    const size = this.uSize;
    const pixel = uvec2(globalId.xy).mul(REQUEST_PIXEL_STRIDE).toVar();
    const isInside = pixel.x
      .lessThan(uint(size.x))
      .and(pixel.y.lessThan(uint(size.y)));
    const depth = getReceiverDepth(this.depth, pixel).toVar();
    If(isInside.and(depth.lessThan(1)), () => {
      const uv = vec2(pixel).add(0.5).div(size);
      const projectionInverse = stage.uCurrentCameraProjectionInverse;
      const view = getViewPosition(uv, depth, projectionInverse).toVar();
      const world = stage.uCurrentCameraWorldMatrix.mul(vec4(view, 1)).xyz;
      const lightPosition = getLightPosition(world).toVar();
      const blendedLevel = getBlendedReceiverLevel(view.length()).toVar();
      const level = uint(blendedLevel).toVar();
      // penumbrae filter up to the search level, and the level past it covers missing pages
      const lastLevel = blendedLevel
        .max(SHADOW_SEARCH_LEVEL)
        .add(1)
        .min(SHADOW_LEVEL_COUNT - 1);
      const endLevel = uint(lastLevel).add(1);
      Loop({ start: level, end: endLevel, type: "uint" }, ({ i }) => {
        // requestFootprint loops over its own i, which would shadow this one
        const requestLevel = i.toVar();
        this.requestFootprint(requestLevel, lightPosition);
      });
    });
  });

  private requestFootprint = Fn<
    [level: Node<"uint">, lightPosition: Node<"vec2">],
    void
  >(([level, lightPosition]) => {
    const pageSize = getPageSize(level).toVar();
    const margin = pageSize.mul(REQUEST_MARGIN_TEXELS / SHADOW_PAGE_TEXELS);
    const firstPosition = lightPosition.sub(margin).div(pageSize);
    const lastPosition = lightPosition.add(margin).div(pageSize);
    const firstPage = getPageCoordinate(firstPosition).toVar();
    const lastPage = getPageCoordinate(lastPosition).toVar();
    const center = getWindowCenter(level).toVar();
    const width = lastPage.x.sub(firstPage.x).add(1).toVar();
    const height = lastPage.y.sub(firstPage.y).add(1);
    Loop({ start: 0, end: width.mul(height), type: "uint" }, ({ i }) => {
      const offset = uvec2(i.mod(width), i.div(width));
      const coordinate = firstPage.add(offset).toVar();
      If(isPageInWindow(coordinate, center), () => {
        const key = getPageKey(level, coordinate);
        setPageBit(this.bits, key);
      });
    });
  }, "void");
}

const createPageBits = (name: string) => {
  const attribute = new StorageBufferAttribute(
    new Uint32Array(PAGE_WORD_COUNT),
    1,
  );
  attribute.name = name;
  return storage(attribute, "uint", PAGE_WORD_COUNT).toAtomic();
};

const resetPageBits = Fn<[bits: StorageBufferNode<"uint">], void>(([bits]) => {
  atomicStore(bits.element(instanceIndex), 0);
});

const hasPageBit = Fn<
  [bits: StorageBufferNode<"uint">, key: Node<"uint">],
  Node<"bool">
>(([bits, key]) => {
  const word = atomicLoad(bits.element(key.div(32)));
  return word.shiftRight(key.mod(32)).bitAnd(1).notEqual(0);
});

const setPageBit = Fn<
  [bits: StorageBufferNode<"uint">, key: Node<"uint">],
  void
>(([bits, key]) => {
  const word = bits.element(key.div(32));
  const mask = uint(1).shiftLeft(key.mod(32));
  If(atomicLoad(word).bitAnd(mask).equal(0), () => {
    atomicOr(word, mask);
  });
}, "void");
