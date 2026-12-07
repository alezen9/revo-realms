import type { Stage } from "../../../engine/render/Stage";
import { Box3, Sphere, type Mesh } from "three";
import {
  Fn,
  If,
  Return,
  atomicAdd,
  atomicStore,
  float,
  instanceIndex,
  storage,
  vec4,
} from "three/tsl";
import {
  IndirectStorageBufferAttribute,
  StorageInstancedBufferAttribute,
} from "three/webgpu";

import { computeSphereFrustumVisibility } from "../../../engine/render/shaderLibrary/frustum";
import { MAX_CANOPY_SWAY } from "./spruceTreesConfig";

// indexCount, instanceCount, firstIndex, baseVertex, firstInstance
const DRAW_ARGUMENTS_STRIDE = 5;
const BARK_INDEX_COUNT = 0;
const BARK_INSTANCE_COUNT = 1;
const CANOPY_INDEX_COUNT = DRAW_ARGUMENTS_STRIDE;
const CANOPY_INSTANCE_COUNT = DRAW_ARGUMENTS_STRIDE + 1;

export class SpruceTreesCompute {
  readonly drawArgumentsAttribute;
  readonly placements;
  readonly visibleMatrices;
  readonly computeResetInstanceCounts;
  readonly computeCull;
  private drawArguments;
  private placementMatrices;
  private visibleMatricesNode;
  private localCenter;
  private localRadius;

  constructor(
    private readonly stage: Stage,
    matrices: Float32Array,
    bark: Mesh,
    canopy: Mesh,
  ) {
    const barkIndex = bark.geometry.index;
    const canopyIndex = canopy.geometry.index;
    if (!barkIndex || !canopyIndex)
      throw new Error("Spruce bark and canopy need indexed geometry");
    const treeCount = matrices.length / 16;

    const drawArgumentValues = new Uint32Array(DRAW_ARGUMENTS_STRIDE * 2);
    drawArgumentValues[BARK_INDEX_COUNT] = barkIndex.count;
    drawArgumentValues[CANOPY_INDEX_COUNT] = canopyIndex.count;
    this.drawArgumentsAttribute = new IndirectStorageBufferAttribute(
      drawArgumentValues,
      1,
    );
    this.drawArgumentsAttribute.name = "spruceTrees.drawArguments";
    this.drawArguments = storage(
      this.drawArgumentsAttribute,
      "uint",
      drawArgumentValues.length,
    ).toAtomic();

    this.placements = new StorageInstancedBufferAttribute(matrices, 16);
    this.placements.name = "spruceTrees.placementMatrices";
    this.placementMatrices = storage(this.placements, "mat4", treeCount);

    const visibleValues = matrices.slice();
    this.visibleMatrices = new StorageInstancedBufferAttribute(
      visibleValues,
      16,
    );
    this.visibleMatrices.name = "spruceTrees.visibleMatrices";
    this.visibleMatricesNode = storage(this.visibleMatrices, "mat4", treeCount);

    const localBounds = new Box3();
    localBounds.expandByObject(bark);
    localBounds.expandByObject(canopy);
    const localSphere = new Sphere();
    localBounds.getBoundingSphere(localSphere);
    const { x, y, z } = localSphere.center;
    this.localCenter = vec4(x, y, z, 1);
    this.localRadius = float(localSphere.radius);

    this.computeResetInstanceCounts = this.resetInstanceCounts().compute(
      1,
      [1],
    );
    this.computeCull = this.cullSpruceTrees().compute(treeCount);
  }

  getDrawArgumentsOffset(draw: number) {
    return draw * DRAW_ARGUMENTS_STRIDE * Uint32Array.BYTES_PER_ELEMENT;
  }

  private resetInstanceCounts = Fn(() => {
    atomicStore(this.drawArguments.element(BARK_INSTANCE_COUNT), 0);
    atomicStore(this.drawArguments.element(CANOPY_INSTANCE_COUNT), 0);
  });

  private cullSpruceTrees = Fn(() => {
    const placement = this.placementMatrices.element(instanceIndex);
    const worldCenter = placement.mul(this.localCenter).xyz;
    const placementScale = placement.mul(vec4(1, 0, 0, 0)).xyz.length();
    const radius = this.localRadius.mul(placementScale).add(MAX_CANOPY_SWAY);
    const isVisible = computeSphereFrustumVisibility(
      worldCenter,
      radius,
      this.stage.uMainCameraFrustumPlanes,
    );
    If(isVisible.equal(0), () => {
      Return();
    });

    const barkInstanceCount = this.drawArguments.element(BARK_INSTANCE_COUNT);
    const canopyInstanceCount = this.drawArguments.element(
      CANOPY_INSTANCE_COUNT,
    );
    const slot = atomicAdd(barkInstanceCount, 1);
    atomicAdd(canopyInstanceCount, 1);
    this.visibleMatricesNode.element(slot).assign(placement);
  });
}
