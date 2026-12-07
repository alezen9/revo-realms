import { Vector2, type Texture } from "three";
import {
  StorageBufferAttribute,
  type Node,
  type StorageBufferNode,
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
import { stage } from "../../Stage";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_SOFT_RECEIVER_THRESHOLD,
} from "../shadowConfig";
import {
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
export const PAGE_WORD_COUNT = SHADOW_PAGE_COUNT / 32;

export class ShadowPageRequests {
  readonly bitsAttribute = createPageBits("Shadow page requests");
  readonly bits = storage(
    this.bitsAttribute,
    "uint",
    PAGE_WORD_COUNT,
  ).toAtomic();
  readonly resetNode = resetPageBits(this.bits)
    .compute(PAGE_WORD_COUNT)
    .setName("Shadow request reset");
  readonly requestNode;
  private readonly uSize = uniform(new Vector2(1, 1));
  private readonly dispatchSize = [1, 1, 1];

  constructor(
    private readonly depth: Texture,
    private readonly softReceiver: Texture,
    private readonly uFilterRadius: Node<"float">,
  ) {
    this.requestNode = this.requestVisiblePages()
      .computeKernel([REQUEST_WORKGROUP_SIZE, REQUEST_WORKGROUP_SIZE])
      .setName("Shadow page requests");
    this.requestNode.dispatchSize = this.dispatchSize;
  }

  update(drawingBufferSize: Vector2) {
    this.uSize.value.copy(drawingBufferSize);
    const groupSpan = REQUEST_WORKGROUP_SIZE * REQUEST_PIXEL_STRIDE;
    const columns = Math.ceil(drawingBufferSize.x / groupSpan);
    const rows = Math.ceil(drawingBufferSize.y / groupSpan);
    this.dispatchSize[0] = Math.max(1, columns);
    this.dispatchSize[1] = Math.max(1, rows);
  }

  dispose() {
    this.resetNode.dispose();
    this.requestNode.dispose();
    this.bitsAttribute.dispose();
  }

  private requestVisiblePages = Fn(() => {
    const depth = texture(this.depth);
    const softReceiver = texture(this.softReceiver);
    const size = this.uSize;
    const pixel = uvec2(globalId.xy).mul(REQUEST_PIXEL_STRIDE).toVar();
    const isInside = pixel.x
      .lessThan(uint(size.x))
      .and(pixel.y.lessThan(uint(size.y)));
    If(isInside, () => {
      const uv = vec2(pixel).add(0.5).div(size).toVar();
      const firstDepth = textureLoad(depth, pixel).level(uint(0)).r.toVar();
      const softness = textureLoad(softReceiver, pixel)
        .level(uint(0))
        .r.toVar();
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
        this.requestSurface(uv, nearDepth, softness);
        If(farDepth.greaterThan(nearDepth), () => {
          this.requestSurface(uv, farDepth, softness);
        });
      }).Else(() => {
        this.requestSurface(uv, firstDepth, softness);
      });
    });
  });

  private requestSurface = Fn<
    [uv: Node<"vec2">, depth: Node<"float">, softness: Node<"float">],
    void
  >(([uv, depth, softness]) => {
    If(depth.lessThan(1), () => {
      const view = getViewPosition(
        uv,
        depth,
        stage.uCurrentCameraProjectionInverse,
      ).toVar();
      const world = stage.uCurrentCameraWorldMatrix.mul(vec4(view, 1)).xyz;
      const lightPosition = getLightPosition(world).toVar();
      const distance = view.length().toVar();
      const isSoft = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
      const softLevel = getSoftReceiverLevel(distance, softness)
        .floor()
        .toVar();
      const receiverLevel = getReceiverLevel(distance);
      const level = isSoft.select(uint(softLevel), receiverLevel).toVar();
      const upperSoftLevel = softLevel.add(1).min(SHADOW_LEVEL_COUNT - 1);
      const upperLevel = uint(upperSoftLevel).toVar();
      this.requestFootprint(level, lightPosition);
      If(isSoft.and(upperLevel.notEqual(level)), () => {
        this.requestFootprint(upperLevel, lightPosition);
      });
      const isFadingLevel = getReceiverLevelFade(distance).greaterThan(0);
      If(isSoft.not().and(isFadingLevel), () => {
        this.requestFootprint(level.add(1), lightPosition);
      });
    });
  }, "void");

  private requestFootprint = Fn<
    [level: Node<"uint">, lightPosition: Node<"vec2">],
    void
  >(([level, lightPosition]) => {
    const pageSize = getPageSize(level).toVar();
    const texelRadius = this.uFilterRadius.max(1.5).add(0.5);
    const margin = pageSize.mul(texelRadius.div(SHADOW_PAGE_TEXELS));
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

export const createPageBits = (name: string) => {
  const attribute = new StorageBufferAttribute(
    new Uint32Array(PAGE_WORD_COUNT),
    1,
  );
  attribute.name = name;
  return attribute;
};

export const resetPageBits = Fn<[bits: StorageBufferNode<"uint">], void>(
  ([bits]) => {
    atomicStore(bits.element(instanceIndex), 0);
  },
);

export const hasPageBit = Fn<
  [bits: StorageBufferNode<"uint">, key: Node<"uint">],
  Node<"bool">
>(([bits, key]) => {
  const word = atomicLoad(bits.element(key.div(32)));
  return word.shiftRight(key.mod(32)).bitAnd(1).notEqual(0);
});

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
