import { Vector2, type Texture } from "three";
import {
  StorageBufferAttribute,
  type Node,
  type StorageBufferNode,
  type TextureNode,
} from "three/webgpu";
import {
  atomicLoad,
  atomicOr,
  atomicStore,
  float,
  Fn,
  getViewPosition,
  globalId,
  If,
  instanceIndex,
  Loop,
  storage,
  texture,
  textureLoad,
  uint,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { MAIN_SCENE_PASS_SAMPLES } from "../../passes/MainScenePass";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGE_GRID_SIZE,
  SHADOW_PAGE_TEXELS,
  SHADOW_SOFT_RECEIVER_THRESHOLD,
} from "../shadowConfig";
import {
  type ShadowClipmap,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageSize,
  getReceiverLevel,
  getReceiverLevelFade,
  getSoftReceiverLevel,
  getWindowCenter,
  isPageInWindow,
} from "./ShadowClipmap";

const REQUEST_PIXEL_STRIDE = 2;
const REQUEST_WORKGROUP_SIZE = 8;
const PAGE_ROW_WORDS = SHADOW_PAGE_GRID_SIZE / 32;
const PAGE_ROW_COUNT = SHADOW_LEVEL_COUNT * SHADOW_PAGE_GRID_SIZE;
export const PAGE_WORD_COUNT = SHADOW_PAGE_COUNT / 32;

export const createPageBits = (label: string, wordCount = PAGE_WORD_COUNT) => {
  const attribute = new StorageBufferAttribute(new Uint32Array(wordCount), 1);
  attribute.name = label;
  return {
    attribute,
    node: storage(attribute, "uint", wordCount).toAtomic(),
  };
};

export const resetPageBits = Fn<[bits: StorageBufferNode<"uint">], void>(
  ([bits]) => {
    atomicStore(bits.element(instanceIndex), 0);
  },
);

export const setPageBit = Fn<
  [bits: StorageBufferNode<"uint">, key: Node<"uint">],
  void
>(([bits, key]) => {
  const word = bits.element(key.div(32));
  const mask = uint(1).shiftLeft(key.mod(32));
  If(atomicLoad(word).bitAnd(mask).equal(0), () => {
    atomicOr(word, mask);
  });
}, "void");

const requestFootprint = Fn<
  [
    clipmap: ShadowClipmap,
    bits: StorageBufferNode<"uint">,
    level: Node<"uint">,
    lightPosition: Node<"vec2">,
    filterRadius: Node<"float">,
  ],
  void
>(([clipmap, bits, level, lightPosition, filterRadius]) => {
  const { cameraPosition, lightBasis } = clipmap;
  const pageSize = getPageSize(level).toVar();
  const texelRadius = filterRadius.max(1.5).add(0.5);
  const margin = pageSize.mul(texelRadius.div(SHADOW_PAGE_TEXELS));
  const firstPage = getPageCoordinate(
    lightPosition.sub(margin).div(pageSize),
  ).toVar();
  const lastPage = getPageCoordinate(
    lightPosition.add(margin).div(pageSize),
  ).toVar();
  const center = getWindowCenter(cameraPosition, lightBasis, level).toVar();
  const width = lastPage.x.sub(firstPage.x).add(1).toVar();
  const height = lastPage.y.sub(firstPage.y).add(1);
  Loop({ start: 0, end: width.mul(height), type: "uint" }, ({ i }) => {
    const coordinate = firstPage.add(uvec2(i.mod(width), i.div(width))).toVar();
    If(isPageInWindow(coordinate, center), () => {
      setPageBit(bits, getPageKey(level, coordinate));
    });
  });
}, "void");

const requestSurface = Fn<
  [
    clipmap: ShadowClipmap,
    bits: StorageBufferNode<"uint">,
    uv: Node<"vec2">,
    depth: Node<"float">,
    softness: Node<"float">,
    filterRadius: Node<"float">,
  ],
  void
>(([clipmap, bits, uv, depth, softness, filterRadius]) => {
  If(depth.lessThan(1), () => {
    const view = getViewPosition(
      uv,
      depth,
      clipmap.projectionMatrixInverse,
    ).toVar();
    const world = clipmap.cameraWorldMatrix.mul(vec4(view, 1)).xyz;
    const lightPosition = getLightPosition(world, clipmap.lightBasis).toVar();
    const distance = view.length().toVar();
    const isSoft = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
    const softLevel = getSoftReceiverLevel(distance, softness).floor().toVar();
    const clipmapIndex = isSoft
      .select(uint(softLevel), getReceiverLevel(distance))
      .toVar();
    const upperIndex = uint(
      softLevel.add(1).min(SHADOW_LEVEL_COUNT - 1),
    ).toVar();
    requestFootprint(clipmap, bits, clipmapIndex, lightPosition, filterRadius);
    If(isSoft.and(upperIndex.notEqual(clipmapIndex)), () => {
      requestFootprint(clipmap, bits, upperIndex, lightPosition, filterRadius);
    });
    const isFadingLevel = getReceiverLevelFade(distance).greaterThan(0);
    If(isSoft.not().and(isFadingLevel), () => {
      const nextIndex = clipmapIndex.add(1);
      requestFootprint(clipmap, bits, nextIndex, lightPosition, filterRadius);
    });
  });
}, "void");

const requestVisiblePages = Fn<
  [
    clipmap: ShadowClipmap,
    bits: StorageBufferNode<"uint">,
    depth: TextureNode,
    softReceiver: TextureNode,
    size: Node<"vec2">,
    filterRadius: Node<"float">,
  ],
  void
>(([clipmap, bits, depth, softReceiver, size, filterRadius]) => {
  const pixel = uvec2(globalId.xy).mul(REQUEST_PIXEL_STRIDE).toVar();
  const isInside = pixel.x
    .lessThan(uint(size.x))
    .and(pixel.y.lessThan(uint(size.y)));
  If(isInside, () => {
    const uv = vec2(pixel).add(0.5).div(size).toVar();
    const firstDepth = textureLoad(depth, pixel).level(uint(0)).r.toVar();
    const softness = textureLoad(softReceiver, pixel).level(uint(0)).r.toVar();
    If(softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD), () => {
      const nearDepth = float(firstDepth).toVar();
      const farDepth = float(firstDepth).toVar();
      for (
        let sampleIndex = 1;
        sampleIndex < MAIN_SCENE_PASS_SAMPLES;
        sampleIndex++
      ) {
        const sampleDepth = textureLoad(depth, pixel)
          .level(uint(sampleIndex))
          .r.toVar();
        nearDepth.assign(nearDepth.min(sampleDepth));
        farDepth.assign(farDepth.max(sampleDepth));
      }
      requestSurface(clipmap, bits, uv, nearDepth, softness, filterRadius);
      If(farDepth.greaterThan(nearDepth), () => {
        requestSurface(clipmap, bits, uv, farDepth, softness, filterRadius);
      });
    }).Else(() => {
      requestSurface(clipmap, bits, uv, firstDepth, softness, filterRadius);
    });
  });
});

export class ShadowPageRequests {
  readonly bits = createPageBits("Shadow page requests");
  private size = uniform(new Vector2(1, 1));
  private dispatchSize = [1, 1, 1];
  readonly resetNode;
  readonly requestNode;

  constructor(
    clipmap: ShadowClipmap,
    depth: Texture,
    softReceiver: Texture,
    filterRadiusTexels: Node<"float"> = float(4.5),
  ) {
    this.resetNode = resetPageBits(this.bits.node)
      .compute(PAGE_WORD_COUNT)
      .setName("Shadow request reset");
    this.requestNode = requestVisiblePages(
      clipmap,
      this.bits.node,
      texture(depth),
      texture(softReceiver),
      this.size,
      filterRadiusTexels,
    )
      .computeKernel([REQUEST_WORKGROUP_SIZE, REQUEST_WORKGROUP_SIZE])
      .setName("Shadow page requests");
    this.requestNode.dispatchSize = this.dispatchSize;
  }

  update(drawingBufferSize: Vector2) {
    this.size.value.copy(drawingBufferSize);
    const groupSpan = REQUEST_WORKGROUP_SIZE * REQUEST_PIXEL_STRIDE;
    this.dispatchSize[0] = Math.max(
      1,
      Math.ceil(drawingBufferSize.x / groupSpan),
    );
    this.dispatchSize[1] = Math.max(
      1,
      Math.ceil(drawingBufferSize.y / groupSpan),
    );
  }
}

export const countOneBits = Fn<[word: Node<"uint">], Node<"uint">>(([word]) => {
  const pairs = word.sub(word.shiftRight(1).bitAnd(0x55555555)).toVar();
  const nibbles = pairs
    .bitAnd(0x33333333)
    .add(pairs.shiftRight(2).bitAnd(0x33333333))
    .toVar();
  const bytes = nibbles.add(nibbles.shiftRight(4)).bitAnd(0x0f0f0f0f);
  return bytes.mul(uint(0x01010101)).shiftRight(24);
});

const countRows = Fn<
  [bits: StorageBufferNode<"uint">, rows: StorageBufferNode<"uint">],
  void
>(([bits, rows]) => {
  const firstWord = instanceIndex.mul(PAGE_ROW_WORDS).toVar();
  const count = uint(0).toVar();
  Loop({ start: 0, end: PAGE_ROW_WORDS, type: "uint" }, ({ i }) => {
    count.addAssign(countOneBits(atomicLoad(bits.element(firstWord.add(i)))));
  });
  rows.element(instanceIndex).assign(count);
});

const prefixRows = Fn<[rows: StorageBufferNode<"uint">], void>(([rows]) => {
  const offset = instanceIndex.mul(SHADOW_PAGE_GRID_SIZE).toVar();
  const prefix = uint(0).toVar();
  Loop({ start: 0, end: SHADOW_PAGE_GRID_SIZE, type: "uint" }, ({ i }) => {
    const rowIndex = offset.add(i).toVar();
    const count = rows.element(rowIndex).toVar();
    rows.element(rowIndex).assign(prefix);
    prefix.addAssign(count);
  });
  rows.element(instanceIndex.add(PAGE_ROW_COUNT)).assign(prefix);
});

const prefixLevels = Fn<[rows: StorageBufferNode<"uint">], void>(([rows]) => {
  const prefix = uint(0).toVar();
  Loop({ start: 0, end: SHADOW_LEVEL_COUNT, type: "uint" }, ({ i }) => {
    const index = i.add(PAGE_ROW_COUNT).toVar();
    const count = rows.element(index).toVar();
    rows.element(index).assign(prefix);
    prefix.addAssign(count);
  });
  rows.element(PAGE_ROW_COUNT + SHADOW_LEVEL_COUNT).assign(prefix);
});

export const createPageRanks = (
  bits: StorageBufferNode<"uint">,
  label: string,
) => {
  const length = PAGE_ROW_COUNT + SHADOW_LEVEL_COUNT + 1;
  const attribute = new StorageBufferAttribute(new Uint32Array(length), 1);
  attribute.name = label;
  const rows = storage(attribute, "uint", length);
  const nodes = [
    countRows(bits, rows)
      .compute(PAGE_ROW_COUNT)
      .setName("Shadow count page rows"),
    prefixRows(rows)
      .compute(SHADOW_LEVEL_COUNT)
      .setName("Shadow rank page rows"),
    prefixLevels(rows).compute(1).setName("Shadow rank page levels"),
  ];
  return { attribute, rows, nodes };
};

export const getPageLevelRequests = (
  ranks: Uint32Array,
  clipmapIndex: number,
) => {
  const offset = PAGE_ROW_COUNT + clipmapIndex;
  return ranks[offset + 1] - ranks[offset];
};

export const getPageTotal = Fn<[rows: StorageBufferNode<"uint">], Node<"uint">>(
  ([rows]) => rows.element(PAGE_ROW_COUNT + SHADOW_LEVEL_COUNT),
);

export const getPageWordRank = Fn<
  [
    bits: StorageBufferNode<"uint">,
    rows: StorageBufferNode<"uint">,
    wordIndex: Node<"uint">,
  ],
  Node<"uint">
>(([bits, rows, wordIndex]) => {
  const row = wordIndex.div(PAGE_ROW_WORDS).toVar();
  const level = row.div(SHADOW_PAGE_GRID_SIZE);
  const firstWordInRow = row.mul(PAGE_ROW_WORDS);
  const rank = rows
    .element(row)
    .add(rows.element(level.add(PAGE_ROW_COUNT)))
    .toVar();
  Loop({ start: firstWordInRow, end: wordIndex, type: "uint" }, ({ i }) => {
    rank.addAssign(countOneBits(atomicLoad(bits.element(i))));
  });
  return rank;
});
