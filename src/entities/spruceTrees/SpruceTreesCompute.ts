import { Box3, BufferAttribute, Sphere, type Mesh } from "three";
import {
  Fn,
  If,
  Loop,
  Return,
  atomicAdd,
  atomicLoad,
  atomicStore,
  float,
  instanceIndex,
  instancedArray,
  localId,
  sin,
  smoothstep,
  storage,
  texture,
  vec2,
  vec3,
  vec4,
  workgroupId,
} from "three/tsl";
import {
  IndirectStorageBufferAttribute,
  StorageBufferAttribute,
  StorageInstancedBufferAttribute,
} from "three/webgpu";
import { assets, environment, stage } from "../../systems";
import { gameTime } from "../../systems/time/gameTime";
import { computeSphereFrustumVisibility } from "../../shaders/frustum";
import { computeWindFieldUv, computeWindVelocity } from "../../shaders/wind";
import { MAX_CANOPY_SWAY, uniforms } from "./spruceTreesConfig";

// indexCount, instanceCount, firstIndex, baseVertex, firstInstance
const DRAW_ARGUMENTS_STRIDE = 5;
const BARK_INDEX_COUNT = 0;
const BARK_INSTANCE_COUNT = 1;
const CANOPY_INDEX_COUNT = DRAW_ARGUMENTS_STRIDE;
const CANOPY_INSTANCE_COUNT = DRAW_ARGUMENTS_STRIDE + 1;
const CANOPY_WORKGROUP_SIZE = 64;

export class SpruceTreesCompute {
  readonly drawArgumentsAttribute;
  readonly visibleMatrices;
  readonly canopyVertexCount: number;
  // x -> swayed canopy vertex x
  // y -> canopy vertex height
  // z -> swayed canopy vertex z
  // w -> homogeneous coordinate
  readonly data1;
  readonly computeUpdate;
  // x -> canopy mesh vertex x
  // y -> canopy mesh vertex y
  // z -> canopy mesh vertex z
  private readonly data2;
  private drawArguments;
  private placementMatrices;
  private visibleMatricesNode;
  private localCenter;
  private localRadius;

  constructor(matrices: Float32Array, bark: Mesh, canopy: Mesh) {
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

    const placementAttribute = new StorageInstancedBufferAttribute(
      matrices,
      16,
    );
    placementAttribute.name = "spruceTrees.placementMatrices";
    this.placementMatrices = storage(placementAttribute, "mat4", treeCount);

    const visibleValues = matrices.slice();
    this.visibleMatrices = new StorageInstancedBufferAttribute(
      visibleValues,
      16,
    );
    this.visibleMatrices.name = "spruceTrees.visibleMatrices";
    this.visibleMatricesNode = storage(this.visibleMatrices, "mat4", treeCount);

    const position = canopy.geometry.getAttribute("position");
    if (
      !(position instanceof BufferAttribute) ||
      !(position.array instanceof Float32Array) ||
      position.itemSize !== 3
    )
      throw new Error("Spruce canopy needs packed float positions");
    this.canopyVertexCount = position.count;
    this.data1 = instancedArray(treeCount * position.count, "vec4");
    this.data1.value.name = "spruceTrees.canopyPositions";
    const source = new StorageBufferAttribute(position.array, 3);
    source.name = "spruceTrees.canopySourcePositions";
    this.data2 = storage(source, "vec3", position.count).toReadOnly();

    const localBounds = new Box3();
    localBounds.expandByObject(bark);
    localBounds.expandByObject(canopy);
    const localSphere = new Sphere();
    localBounds.getBoundingSphere(localSphere);
    const { x, y, z } = localSphere.center;
    this.localCenter = vec4(x, y, z, 1);
    this.localRadius = float(localSphere.radius);

    this.computeUpdate = [
      Fn(this.resetInstanceCounts)().compute(1, [1]),
      Fn(this.cullSpruceTrees)().compute(treeCount),
      Fn(this.animateCanopy)().compute(treeCount * CANOPY_WORKGROUP_SIZE, [
        CANOPY_WORKGROUP_SIZE,
      ]),
    ];
  }

  getDrawArgumentsOffset(draw: number) {
    return draw * DRAW_ARGUMENTS_STRIDE * Uint32Array.BYTES_PER_ELEMENT;
  }

  private resetInstanceCounts = () => {
    atomicStore(this.drawArguments.element(BARK_INSTANCE_COUNT), 0);
    atomicStore(this.drawArguments.element(CANOPY_INSTANCE_COUNT), 0);
  };

  private cullSpruceTrees = () => {
    const placement = this.placementMatrices.element(instanceIndex);
    const worldCenter = placement.mul(this.localCenter).xyz;
    const placementScale = placement.mul(vec4(1, 0, 0, 0)).xyz.length();
    const radius = this.localRadius.mul(placementScale).add(MAX_CANOPY_SWAY);
    const isVisible = computeSphereFrustumVisibility(
      worldCenter,
      radius,
      stage.uFrustumPlanes,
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
  };

  private animateCanopy = () => {
    const tree = workgroupId.x;
    const visibleCount = atomicLoad(
      this.drawArguments.element(CANOPY_INSTANCE_COUNT),
    );
    If(tree.greaterThanEqual(visibleCount), () => {
      Return();
    });

    const placement = this.visibleMatricesNode.element(tree).toVar();
    const vertexOffset = tree.mul(this.canopyVertexCount);
    const { uWindTravel, uWindFieldSize, uWindVelocity, uWindVariation } =
      environment;
    const { uCanopyDrag, uCanopySwayAmount, uCanopySwaySpeed } = uniforms;
    Loop(
      {
        start: localId.x,
        end: this.canopyVertexCount,
        type: "uint",
        update: CANOPY_WORKGROUP_SIZE,
      },
      ({ i: vertex }) => {
        const meshPosition = this.data2.element(vertex).toVar();
        const worldPosition = placement.mul(vec4(meshPosition, 1)).xyz.toVar();
        const canopyXZ = worldPosition.xz;
        const distanceFromTrunk = meshPosition.xz.length();
        const reach = smoothstep(0.65, 3, distanceFromTrunk);
        const windFieldUv = computeWindFieldUv(
          canopyXZ,
          uWindTravel,
          uWindFieldSize,
        );
        const windSample = texture(assets.resources.noiseAtlas, windFieldUv);
        const windVelocity = computeWindVelocity(
          windSample,
          uWindVelocity,
          uWindVariation,
        );
        const windSpeed = windVelocity.length();
        const lean = windVelocity.mul(windSpeed).mul(uCanopyDrag);

        const waveOffset = canopyXZ.dot(vec2(0.11, 0.07));
        const swayPhase = gameTime.mul(uCanopySwaySpeed).sub(waveOffset);
        const swing = sin(swayPhase).mul(uCanopySwayAmount);
        const sway = windVelocity.mul(swing);

        const canopyPush = lean.add(sway).mul(reach);
        const position = worldPosition.add(vec3(canopyPush.x, 0, canopyPush.y));
        this.data1.element(vertexOffset.add(vertex)).assign(vec4(position, 1));
      },
    );
  };
}
