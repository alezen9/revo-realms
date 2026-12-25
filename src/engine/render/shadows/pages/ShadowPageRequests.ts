import { Vector2 } from "three";
import type { Node } from "three/webgpu";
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
import { renderDevice } from "../../RenderDevice";
import type { MainScenePass } from "../../passes/MainScenePass";
import { SHADOW_SLICES_TOWARD_SUN, SHADOW_COLUMN_COUNT } from "../shadowConfig";
import {
  getColumn,
  getFinestLevel,
  getLastLevel,
  getPageCoordinate,
  getReadPosition,
  getSliceBits,
  getSmallestBlurInTexels,
} from "./ShadowClipmap";
import { createStorage } from "./ShadowPageCache";

const WORKGROUP_SIZE = 8;
const PIXELS_BETWEEN_REQUESTS = 2;
const WORKGROUP_PIXELS = WORKGROUP_SIZE * PIXELS_BETWEEN_REQUESTS;

export class ShadowPageRequests {
  readonly bits = createStorage(SHADOW_COLUMN_COUNT, "requests").toAtomic();
  readonly node;
  private readonly uSize = uniform(new Vector2(1, 1));
  private readonly dispatchSize = [1, 1, 1];

  constructor(private readonly mainScenePass: MainScenePass) {
    this.node = this.requestSurfacePages()
      .computeKernel([WORKGROUP_SIZE, WORKGROUP_SIZE])
      .setName("Shadow page requests");
    this.node.dispatchSize = this.dispatchSize;
  }

  updateSize() {
    this.uSize.value.copy(renderDevice.sizeInPixels);
    this.dispatchSize[0] = Math.ceil(
      renderDevice.sizeInPixels.x / WORKGROUP_PIXELS,
    );
    this.dispatchSize[1] = Math.ceil(
      renderDevice.sizeInPixels.y / WORKGROUP_PIXELS,
    );
  }

  requestPages = Fn<[column: Node<"uint">, slice: Node<"uint">], void>(
    ([column, slice]) => {
      const requestedSlices = this.bits.element(column);
      const firstSlice = slice.sub(SHADOW_SLICES_TOWARD_SUN);
      const pages = getSliceBits(firstSlice, slice).toVar();
      If(atomicLoad(requestedSlices).bitAnd(pages).notEqual(pages), () => {
        atomicOr(requestedSlices, pages);
      });
    },
    "void",
  );

  private requestSurfacePages = Fn(() => {
    const { uSize, mainScenePass } = this;
    const pixel = uvec2(globalId.xy).mul(PIXELS_BETWEEN_REQUESTS).toVar();
    const isInside = pixel.x
      .lessThan(uint(uSize.x))
      .and(pixel.y.lessThan(uint(uSize.y)));
    const depth = mainScenePass.loadNearestDepth(pixel).toVar();
    If(isInside.and(depth.lessThan(1)), () => {
      const uv = vec2(pixel).add(0.5).div(uSize);
      const receiver = mainScenePass.getSurface(uv, depth).toVar();
      const finestLevel = getFinestLevel(receiver.w).toVar();
      const smallestBlur = getSmallestBlurInTexels(finestLevel);
      const lastLevel = getLastLevel(receiver.y, smallestBlur).toVar();
      Loop(
        { start: uint(finestLevel), end: lastLevel.add(1), type: "uint" },
        ({ i }) => {
          const level = i.toVar();
          const pagePosition = getReadPosition(receiver.xyz, level);
          const coordinate = getPageCoordinate(pagePosition).toVar();
          this.requestPages(getColumn(coordinate, level), coordinate.z);
        },
      );
    });
  });
}
