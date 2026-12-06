import { Box3, BufferAttribute, Matrix4, Vector3, type Mesh } from "three";
import {
  BatchedMesh,
  InstancedMesh,
  NodeMaterial,
  type Node,
} from "three/webgpu";
import {
  ShadowGeometryCache,
  type ShadowPreparedGeometry,
} from "./shadowMeshlets";
import { getDefaultCaster } from "./shadowCasterDefaults";

export type ShadowLayerKind = "static" | "dynamic";

export type ShadowCasterOptions = {
  isDynamic?: boolean;
  depthBias?: number;
  opacityNode?: Node<"float">;
  positionNode?: Node<"vec3">;
  getMaxPositionDisplacement?: () => number;
  placements?: InstancedMesh["instanceMatrix"];
};

export type ShadowCaster = {
  setDepthBias: (depthBias: number) => void;
  remove: VoidFunction;
};

export type CasterEntry = {
  mesh: Mesh;
  type: ShadowLayerKind;
  depthBias: number;
  opacityNode?: Node<"float">;
  positionNode?: Node<"vec3">;
  getMaxPositionDisplacement?: () => number;
  placements?: InstancedMesh["instanceMatrix"];
  alphaTest: number;
  displacement?: number;
  instances: { id: number; geometry: ShadowPreparedGeometry }[];
  bounds: Box3;
  worldMatrix: Matrix4;
  sourceCount: number;
  sourceGeometry: Mesh["geometry"];
  sourcePosition: ReturnType<Mesh["geometry"]["getAttribute"]>;
  sourcePositionVersion: number;
  sourceUv: ReturnType<Mesh["geometry"]["getAttribute"]>;
  sourceUvVersion: number;
  sourceIndex: Mesh["geometry"]["index"];
  sourceIndexVersion: number;
  sourceMatrix?: InstancedMesh["instanceMatrix"];
  sourceMatrixVersion: number;
  topologyVersion: number;
  matrixVersion: number;
};

const getAttributeVersion = (
  attribute: CasterEntry["sourcePosition"] | null,
) => {
  if (!attribute) return -1;
  return attribute instanceof BufferAttribute
    ? attribute.version
    : attribute.data.version;
};

const getInstanceCount = (mesh: Mesh, positionNode?: Node<"vec3">) => {
  if (mesh instanceof BatchedMesh) return mesh.instanceCount;
  if (mesh instanceof InstancedMesh || positionNode) return mesh.count;
  return 1;
};

export const readCasterMatrix = (
  caster: CasterEntry,
  id: number,
  matrix: Matrix4,
) => {
  const { mesh, sourceMatrix } = caster;
  if (sourceMatrix) matrix.fromArray(sourceMatrix.array, id * 16);
  else if (mesh instanceof BatchedMesh) mesh.getMatrixAt(id, matrix);
};

export class ShadowCasters {
  private entries = new Map<Mesh, CasterEntry>();
  private geometryCache = new ShadowGeometryCache();
  private staticInvalidations: Box3[] = [];
  private staticBiasEdits = new Set<CasterEntry>();
  private hasStaticGeometryChanged = false;
  private hasStaticPlacementChanged = false;
  private hasDynamicRosterChanged = false;
  private instanceMatrix = new Matrix4();
  private instanceBounds = new Box3();
  private displacementExtent = new Vector3();

  get casters() {
    return this.entries.values();
  }

  add(mesh: Mesh, options: ShadowCasterOptions = {}): ShadowCaster {
    if (this.entries.has(mesh))
      throw new Error(`Shadow caster already added: ${mesh.name}`);
    const defaults = getDefaultCaster(mesh);
    const {
      isDynamic = false,
      depthBias = 0,
      opacityNode,
      positionNode,
      getMaxPositionDisplacement,
      placements,
    } = { ...defaults, ...options };
    const type = isDynamic ? "dynamic" : "static";
    if (!Number.isFinite(depthBias) || depthBias < 0)
      throw new Error(`Invalid shadow depth bias: ${mesh.name}`);
    if (positionNode && type !== "dynamic")
      throw new Error(
        `Shadow position node needs a dynamic caster: ${mesh.name}`,
      );
    if (getMaxPositionDisplacement && !positionNode)
      throw new Error(
        `Shadow displacement bound needs a position node: ${mesh.name}`,
      );
    if (type !== "static" && mesh instanceof BatchedMesh)
      throw new Error(`Batched shadow caster must be static: ${mesh.name}`);
    if (
      placements &&
      (!(mesh instanceof InstancedMesh) || placements.itemSize !== 16)
    )
      throw new Error(
        `Shadow placements require instance matrices: ${mesh.name}`,
      );

    const { material, geometry } = mesh;
    const alphaTest = material instanceof NodeMaterial ? material.alphaTest : 0;
    if (opacityNode && alphaTest <= 0)
      throw new Error(`Shadow opacity needs material alphaTest: ${mesh.name}`);
    mesh.updateWorldMatrix(true, false);
    const caster: CasterEntry = {
      mesh,
      type,
      depthBias,
      opacityNode,
      positionNode,
      getMaxPositionDisplacement,
      placements,
      alphaTest,
      instances: [],
      bounds: new Box3(),
      worldMatrix: mesh.matrixWorld.clone(),
      sourceCount: -1,
      sourceGeometry: geometry,
      sourcePosition: geometry.getAttribute("position"),
      sourcePositionVersion: -1,
      sourceUv: geometry.getAttribute("uv"),
      sourceUvVersion: -1,
      sourceIndex: geometry.index,
      sourceIndexVersion: -1,
      sourceMatrixVersion: -1,
      topologyVersion: 0,
      matrixVersion: 0,
    };
    this.entries.set(mesh, caster);
    this.noteTopologyChanged(type);
    return {
      setDepthBias: this.setDepthBias.bind(this, caster),
      remove: this.remove.bind(this, caster),
    };
  }

  private remove(caster: CasterEntry) {
    if (this.entries.get(caster.mesh) !== caster) return;
    if (caster.type === "static" && !caster.bounds.isEmpty())
      this.staticInvalidations.push(caster.bounds.clone());
    this.entries.delete(caster.mesh);
    this.staticBiasEdits.delete(caster);
    this.noteTopologyChanged(caster.type);
  }

  private setDepthBias(caster: CasterEntry, depthBias: number) {
    if (!Number.isFinite(depthBias) || depthBias < 0)
      throw new Error(`Invalid shadow depth bias: ${caster.mesh.name}`);
    if (caster.depthBias === depthBias) return;
    caster.depthBias = depthBias;
    caster.matrixVersion++;
    if (caster.type === "static") this.staticBiasEdits.add(caster);
  }

  prepare() {
    for (const caster of this.casters) this.syncCaster(caster);
  }

  sync() {
    this.prepare();
    for (const caster of this.staticBiasEdits) this.invalidateBiasEdit(caster);
    this.staticBiasEdits.clear();
    const {
      staticInvalidations,
      hasStaticGeometryChanged,
      hasStaticPlacementChanged,
      hasDynamicRosterChanged,
    } = this;
    this.staticInvalidations = [];
    this.hasStaticGeometryChanged = false;
    this.hasStaticPlacementChanged = false;
    this.hasDynamicRosterChanged = false;
    return {
      staticInvalidations,
      hasStaticGeometryChanged,
      hasStaticPlacementChanged,
      hasDynamicRosterChanged,
    };
  }

  private invalidateBiasEdit(caster: CasterEntry) {
    const { mesh, worldMatrix, bounds } = caster;
    if (bounds.isEmpty()) return;
    if (!(mesh instanceof InstancedMesh || mesh instanceof BatchedMesh)) {
      this.staticInvalidations.push(bounds.clone());
      return;
    }
    for (const { id, geometry } of caster.instances) {
      readCasterMatrix(caster, id, this.instanceMatrix);
      this.instanceMatrix.premultiply(worldMatrix);
      this.staticInvalidations.push(
        geometry.bounds.clone().applyMatrix4(this.instanceMatrix),
      );
    }
  }

  private noteTopologyChanged(type: ShadowLayerKind) {
    if (type === "static") this.hasStaticGeometryChanged = true;
    else this.hasDynamicRosterChanged = true;
  }

  private syncCaster(caster: CasterEntry) {
    const { mesh, type, positionNode, getMaxPositionDisplacement, placements } =
      caster;
    mesh.updateWorldMatrix(true, false);
    const { geometry, matrixWorld } = mesh;
    const position = geometry.getAttribute("position");
    const uv = geometry.getAttribute("uv");
    const { index } = geometry;
    const count = placements?.count ?? getInstanceCount(mesh, positionNode);
    const positionVersion = getAttributeVersion(position);
    const uvVersion = getAttributeVersion(uv);
    const indexVersion = getAttributeVersion(index);
    const hasTopologyChanged =
      geometry !== caster.sourceGeometry ||
      count !== caster.sourceCount ||
      position !== caster.sourcePosition ||
      positionVersion !== caster.sourcePositionVersion ||
      uv !== caster.sourceUv ||
      uvVersion !== caster.sourceUvVersion ||
      index !== caster.sourceIndex ||
      indexVersion !== caster.sourceIndexVersion;
    const sourceMatrix =
      mesh instanceof InstancedMesh
        ? (placements ?? mesh.instanceMatrix)
        : undefined;
    const sourceMatrixVersion = sourceMatrix?.version ?? -1;
    const hasMatrixChanged =
      !caster.worldMatrix.equals(matrixWorld) ||
      sourceMatrix !== caster.sourceMatrix ||
      sourceMatrixVersion !== caster.sourceMatrixVersion;
    const displacement = getMaxPositionDisplacement?.();
    if (
      displacement !== undefined &&
      (!Number.isFinite(displacement) || displacement < 0)
    )
      throw new Error(`Invalid shadow displacement bound: ${mesh.name}`);
    if (
      !hasTopologyChanged &&
      !hasMatrixChanged &&
      displacement === caster.displacement
    )
      return;
    if (type === "static" && !caster.bounds.isEmpty())
      this.staticInvalidations.push(caster.bounds.clone());
    if (hasTopologyChanged) {
      caster.sourceGeometry = geometry;
      caster.sourceCount = count;
      caster.sourcePosition = position;
      caster.sourcePositionVersion = positionVersion;
      caster.sourceUv = uv;
      caster.sourceUvVersion = uvVersion;
      caster.sourceIndex = index;
      caster.sourceIndexVersion = indexVersion;
      caster.topologyVersion++;
      this.prepareInstances(caster);
      this.noteTopologyChanged(type);
    }
    if (type === "static" && hasMatrixChanged)
      this.hasStaticPlacementChanged = true;
    caster.sourceMatrix = sourceMatrix;
    caster.sourceMatrixVersion = sourceMatrixVersion;
    caster.worldMatrix.copy(matrixWorld);
    caster.displacement = displacement;
    caster.matrixVersion++;
    this.updateBounds(caster);
    if (type === "static" && !caster.bounds.isEmpty())
      this.staticInvalidations.push(caster.bounds.clone());
  }

  private prepareInstances(caster: CasterEntry) {
    const { mesh, sourceGeometry, sourceCount } = caster;
    caster.instances.length = 0;
    if (mesh instanceof BatchedMesh) {
      for (let id = 0; id < sourceCount; id++) {
        if (!mesh.getVisibleAt(id)) continue;
        const range = mesh.getGeometryRangeAt(mesh.getGeometryIdAt(id));
        if (!range)
          throw new Error(`Missing shadow geometry range: ${mesh.name}`);
        caster.instances.push({
          id,
          geometry: this.geometryCache.get(sourceGeometry, range),
        });
      }
      return;
    }
    const count =
      sourceGeometry.index?.count ??
      sourceGeometry.getAttribute("position").count;
    const geometry = this.geometryCache.get(sourceGeometry, {
      start: 0,
      count,
    });
    for (let id = 0; id < sourceCount; id++)
      caster.instances.push({ id, geometry });
  }

  private updateBounds(caster: CasterEntry) {
    const { mesh, bounds, worldMatrix, displacement } = caster;
    const isInstanced =
      mesh instanceof InstancedMesh || mesh instanceof BatchedMesh;
    bounds.makeEmpty();
    for (const { id, geometry } of caster.instances) {
      this.instanceBounds.copy(geometry.bounds);
      if (isInstanced) {
        readCasterMatrix(caster, id, this.instanceMatrix);
        this.instanceBounds.applyMatrix4(this.instanceMatrix);
      }
      bounds.union(this.instanceBounds);
    }
    const geometryBounds = mesh.geometry.boundingBox;
    if (!isInstanced && geometryBounds) bounds.union(geometryBounds);
    if (bounds.isEmpty()) return;
    bounds.applyMatrix4(worldMatrix);
    if (displacement !== undefined) {
      const { elements: e } = worldMatrix;
      this.displacementExtent
        .set(
          Math.hypot(e[0], e[4], e[8]),
          Math.hypot(e[1], e[5], e[9]),
          Math.hypot(e[2], e[6], e[10]),
        )
        .multiplyScalar(displacement);
      bounds.expandByVector(this.displacementExtent);
    }
    if (
      ![...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite)
    )
      throw new Error(`Shadow caster has non-finite bounds: ${mesh.name}`);
  }
}

export const shadowCasters = new ShadowCasters();
