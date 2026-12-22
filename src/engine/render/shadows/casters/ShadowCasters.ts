import { Box3, Matrix4, type Mesh } from "three";
import { InstancedMesh, NodeMaterial, type Node } from "three/webgpu";
import { getShadowGeometry, type ShadowGeometry } from "./shadowClusters";
import { shadowMasks } from "./ShadowMasks";

export type ShadowCasterOptions = {
  positionNode?: Node<"vec3">;
  getMaskUv?: (uv: Node<"vec2">, instance: Node<"uint">) => Node<"vec2">;
  instanceMatrix?: InstancedMesh["instanceMatrix"];
};

export type CasterEntry = ShadowCasterOptions & {
  mesh: Mesh;
  maskId: number;
  geometry: ShadowGeometry;
  instanceCount: number;
  worldMatrix: Matrix4;
  topInMeters: number;
  instanceMatrixVersion: number;
  matrixVersion: number;
};

export class ShadowCasters {
  private entries = new Map<Mesh, CasterEntry>();
  private hasTopologyChanged = false;
  private readonly instanceMatrix = new Matrix4();
  private readonly instanceBounds = new Box3();
  // world height of the highest one
  topInMeters = 0;

  get casters() {
    return this.entries.values();
  }

  add(mesh: Mesh, options: ShadowCasterOptions = {}) {
    const { material } = mesh;
    const hasNodes = material instanceof NodeMaterial;
    const isInstanced = mesh instanceof InstancedMesh;
    const meshInstances = isInstanced ? mesh.instanceMatrix : undefined;
    const caster: CasterEntry = {
      ...options,
      mesh,
      maskId: hasNodes ? shadowMasks.getMaskId(material) : 0,
      instanceMatrix: options.instanceMatrix ?? meshInstances,
      geometry: getShadowGeometry(mesh.geometry),
      instanceCount: -1,
      worldMatrix: new Matrix4(),
      topInMeters: 0,
      instanceMatrixVersion: -1,
      matrixVersion: 0,
    };
    this.entries.set(mesh, caster);
    this.hasTopologyChanged = true;
  }

  // true -> a caster came, went or changed its instance count
  sync() {
    this.topInMeters = 0;
    for (const caster of this.casters) {
      this.syncCaster(caster);
      this.topInMeters = Math.max(this.topInMeters, caster.topInMeters);
    }
    const { hasTopologyChanged } = this;
    this.hasTopologyChanged = false;
    return hasTopologyChanged;
  }

  private syncCaster(caster: CasterEntry) {
    const { mesh, positionNode, instanceMatrix } = caster;
    mesh.updateWorldMatrix(true, false);
    const hasMeshCount =
      mesh instanceof InstancedMesh || positionNode !== undefined;
    const meshCount = hasMeshCount ? mesh.count : 1;
    const instanceCount = instanceMatrix?.count ?? meshCount;
    const instanceMatrixVersion = instanceMatrix?.version ?? 0;
    if (instanceCount !== caster.instanceCount) {
      caster.instanceCount = instanceCount;
      this.hasTopologyChanged = true;
    }
    const hasMoved =
      !caster.worldMatrix.equals(mesh.matrixWorld) ||
      instanceMatrixVersion !== caster.instanceMatrixVersion;
    if (!hasMoved) return;
    caster.instanceMatrixVersion = instanceMatrixVersion;
    caster.worldMatrix.copy(mesh.matrixWorld);
    caster.matrixVersion++;
    caster.topInMeters = this.getTopInMeters(caster);
  }

  private getTopInMeters(caster: CasterEntry) {
    const { geometry, worldMatrix, instanceCount } = caster;
    const { instanceMatrix, instanceBounds } = this;
    let top = 0;
    for (let id = 0; id < instanceCount; id++) {
      instanceMatrix.identity();
      readInstanceMatrix(caster, id, instanceMatrix);
      instanceBounds.copy(geometry.bounds).applyMatrix4(instanceMatrix);
      instanceBounds.applyMatrix4(worldMatrix);
      top = Math.max(top, instanceBounds.max.y);
    }
    return top;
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
