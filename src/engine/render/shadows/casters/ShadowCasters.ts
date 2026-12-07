import { Box3, Matrix4, type Mesh } from "three";
import { InstancedMesh, NodeMaterial, type Node } from "three/webgpu";
import { getShadowGeometry, type ShadowGeometry } from "./shadowMeshlets";

export type ShadowLayerKind = "static" | "dynamic";

export type ShadowCasterOptions = {
  isDynamic?: boolean;
  depthBias?: number;
  positionNode?: Node<"vec3">;
  // the mesh may draw only the visible instances, while shadows need all of them
  instanceMatrix?: InstancedMesh["instanceMatrix"];
};

export type ShadowCaster = {
  setDepthBias: (depthBias: number) => void;
  remove: VoidFunction;
};

export type CasterEntry = {
  mesh: Mesh;
  type: ShadowLayerKind;
  depthBias: number;
  positionNode?: Node<"vec3">;
  opacityNode?: Node;
  alphaTest: number;
  instanceMatrix?: InstancedMesh["instanceMatrix"];
  geometry: ShadowGeometry;
  instanceCount: number;
  bounds: Box3;
  worldMatrix: Matrix4;
  instanceMatrixVersion: number;
  matrixVersion: number;
  topologyVersion: number;
};

export class ShadowCasters {
  private entries = new Map<Mesh, CasterEntry>();
  private invalidations: Box3[] = [];
  private hasTopologyChanged = false;
  private hasStaticMoved = false;
  private instanceMatrix = new Matrix4();
  private instanceBounds = new Box3();

  get casters() {
    return this.entries.values();
  }

  add(mesh: Mesh, options: ShadowCasterOptions = {}): ShadowCaster {
    const { isDynamic, depthBias = 0, positionNode, instanceMatrix } = options;
    const { material } = mesh;
    const isMasked = material instanceof NodeMaterial && material.alphaTest > 0;
    const isInstanced = mesh instanceof InstancedMesh;
    const caster: CasterEntry = {
      mesh,
      type: isDynamic ? "dynamic" : "static",
      depthBias,
      positionNode,
      opacityNode: isMasked ? (material.opacityNode ?? undefined) : undefined,
      alphaTest: isMasked ? material.alphaTest : 0,
      instanceMatrix:
        instanceMatrix ?? (isInstanced ? mesh.instanceMatrix : undefined),
      geometry: getShadowGeometry(mesh.geometry),
      instanceCount: -1,
      bounds: new Box3(),
      worldMatrix: new Matrix4(),
      instanceMatrixVersion: -1,
      matrixVersion: 0,
      topologyVersion: 0,
    };
    this.entries.set(mesh, caster);
    this.hasTopologyChanged = true;
    return {
      setDepthBias: this.setDepthBias.bind(this, caster),
      remove: this.remove.bind(this, caster),
    };
  }

  prepare() {
    for (const caster of this.casters) this.syncCaster(caster);
  }

  sync() {
    this.prepare();
    const { invalidations, hasTopologyChanged, hasStaticMoved } = this;
    this.invalidations = [];
    this.hasTopologyChanged = false;
    this.hasStaticMoved = false;
    return { invalidations, hasTopologyChanged, hasStaticMoved };
  }

  private remove(caster: CasterEntry) {
    if (this.entries.get(caster.mesh) !== caster) return;
    if (caster.type === "static") this.invalidate(caster.bounds);
    this.entries.delete(caster.mesh);
    this.hasTopologyChanged = true;
  }

  private setDepthBias(caster: CasterEntry, depthBias: number) {
    if (caster.depthBias === depthBias) return;
    caster.depthBias = depthBias;
    caster.matrixVersion++;
    if (caster.type === "static") this.invalidate(caster.bounds);
  }

  private invalidate(bounds: Box3) {
    if (bounds.isEmpty()) return;
    this.invalidations.push(bounds.clone());
  }

  private syncCaster(caster: CasterEntry) {
    const { mesh, type, positionNode, instanceMatrix } = caster;
    mesh.updateWorldMatrix(true, false);
    const hasMeshCount =
      mesh instanceof InstancedMesh || positionNode !== undefined;
    const meshCount = hasMeshCount ? mesh.count : 1;
    const instanceCount = instanceMatrix?.count ?? meshCount;
    const instanceMatrixVersion = instanceMatrix?.version ?? 0;
    const hasTopologyChanged = instanceCount !== caster.instanceCount;
    const hasMoved =
      !caster.worldMatrix.equals(mesh.matrixWorld) ||
      instanceMatrixVersion !== caster.instanceMatrixVersion;
    if (!hasTopologyChanged && !hasMoved) return;
    const isStatic = type === "static";
    if (isStatic) this.invalidate(caster.bounds);
    if (hasTopologyChanged) {
      caster.instanceCount = instanceCount;
      caster.topologyVersion++;
      this.hasTopologyChanged = true;
    }
    if (isStatic && hasMoved) this.hasStaticMoved = true;
    caster.instanceMatrixVersion = instanceMatrixVersion;
    caster.worldMatrix.copy(mesh.matrixWorld);
    caster.matrixVersion++;
    this.updateBounds(caster);
    if (isStatic) this.invalidate(caster.bounds);
  }

  private updateBounds(caster: CasterEntry) {
    const { mesh, bounds, worldMatrix, geometry, instanceMatrix } = caster;
    bounds.makeEmpty();
    if (instanceMatrix) {
      for (let id = 0; id < caster.instanceCount; id++) {
        readInstanceMatrix(caster, id, this.instanceMatrix);
        this.instanceBounds.copy(geometry.bounds);
        this.instanceBounds.applyMatrix4(this.instanceMatrix);
        bounds.union(this.instanceBounds);
      }
    } else {
      bounds.copy(geometry.bounds);
      const { boundingBox } = mesh.geometry;
      if (boundingBox) bounds.union(boundingBox);
    }
    if (!bounds.isEmpty()) bounds.applyMatrix4(worldMatrix);
  }
}

export const readInstanceMatrix = (
  caster: CasterEntry,
  id: number,
  matrix: Matrix4,
) => {
  const { instanceMatrix } = caster;
  if (instanceMatrix) matrix.fromArray(instanceMatrix.array, id * 16);
};

export const shadowCasters = new ShadowCasters();
