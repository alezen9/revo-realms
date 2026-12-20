import type { Box3 } from "three";
import type { ComputeNode } from "three/webgpu";
import { ShadowCasterGroup } from "../casters/ShadowCasterGroup";
import { shadowCasters, type CasterEntry } from "../casters/ShadowCasters";
import { packGroupContent } from "../casters/shadowClusters";
import { shadowClipmap } from "../pages/ShadowClipmap";
import type {
  ShadowPageCache,
  ShadowPageLayer,
} from "../pages/ShadowPageCache";
import type { ShadowPageRequests } from "../pages/ShadowPageRequests";

type GroupEntry = {
  casters: CasterEntry[];
  topologyVersions: number[];
  group: ShadowCasterGroup;
};

export type ShadowCasterChanges = ReturnType<ShadowRasterizer["sync"]>;

export class ShadowRasterizer {
  private readonly staticGroups = new Map<string, GroupEntry>();
  private readonly dynamicGroups = new Map<string, GroupEntry>();

  constructor(
    private readonly cache: ShadowPageCache,
    private readonly requests: ShadowPageRequests,
  ) {}

  prepare() {
    shadowCasters.prepare();
    this.updateGroups();
  }

  sync(terrainBounds: Box3, hasSunChanged: boolean) {
    const changes = shadowCasters.sync();
    if (changes.hasTopologyChanged) this.updateGroups();
    for (const { group } of this.staticGroups.values())
      group.syncMatrices(hasSunChanged);
    for (const { group } of this.dynamicGroups.values())
      group.syncMatrices(hasSunChanged);
    const hasStaticRangeChanged = this.syncDepthRange(
      terrainBounds,
      hasSunChanged,
    );
    return { ...changes, hasStaticRangeChanged };
  }

  collectStatic(nodes: ComputeNode[]) {
    for (const { group } of this.staticGroups.values()) {
      group.collectBounds(nodes);
      group.collectWork(nodes);
    }
  }

  collectDynamicBounds(nodes: ComputeNode[]) {
    nodes.push(this.requests.dynamicResetNode);
    for (const { group } of this.dynamicGroups.values())
      group.collectBounds(nodes);
  }

  collectDynamicWork(nodes: ComputeNode[]) {
    for (const { group } of this.dynamicGroups.values())
      group.collectWork(nodes);
  }

  private updateGroups() {
    const staticCasters = new Map<string, CasterEntry[]>();
    const dynamicCasters = new Map<string, CasterEntry[]>();
    for (const caster of shadowCasters.casters) {
      const isStatic = caster.type === "static";
      const groups = isStatic ? staticCasters : dynamicCasters;
      const key = caster.positionNode ? caster.mesh.uuid : "shared";
      const group = groups.get(key);
      if (group) group.push(caster);
      else groups.set(key, [caster]);
    }
    const { staticLayer, dynamicLayer } = this.cache;
    this.syncGroups(this.staticGroups, staticCasters, staticLayer);
    this.syncGroups(this.dynamicGroups, dynamicCasters, dynamicLayer);
  }

  private syncGroups(
    groups: Map<string, GroupEntry>,
    castersByKey: Map<string, CasterEntry[]>,
    layer: ShadowPageLayer,
  ) {
    for (const [key, { group }] of groups) {
      if (castersByKey.has(key)) continue;
      group.dispose();
      groups.delete(key);
    }
    for (const [key, casters] of castersByKey) {
      const existing = groups.get(key);
      const topologyVersions = casters.map(
        ({ topologyVersion }) => topologyVersion,
      );
      if (existing && isSameTopology(existing, casters, topologyVersions))
        continue;
      const content = packGroupContent(casters);
      if (existing?.group.setContent(content)) {
        existing.casters = casters;
        existing.topologyVersions = topologyVersions;
        continue;
      }
      const requests = layer.kind === "dynamic" ? this.requests : undefined;
      const group = new ShadowCasterGroup(layer, content, requests);
      groups.set(key, { casters, topologyVersions, group });
      existing?.group.dispose();
    }
  }

  private syncDepthRange(terrain: Box3, canShrink: boolean) {
    const direction = shadowClipmap.uShadowDirection.value;
    let minimum = getNearDistance(terrain, direction);
    let maximum = getFarDistance(terrain, direction);
    for (const caster of shadowCasters.casters) {
      if (caster.bounds.isEmpty()) continue;
      const far = getFarDistance(caster.bounds, direction);
      const near = getNearDistance(caster.bounds, direction);
      minimum = Math.min(minimum, near);
      maximum = Math.max(maximum, far);
    }
    minimum = Math.floor(minimum);
    maximum = Math.ceil(maximum) + 1;
    const { uMinimumDistance, uMaximumDistance } = this.cache;
    if (!canShrink) {
      minimum = Math.min(minimum, uMinimumDistance.value);
      maximum = Math.max(maximum, uMaximumDistance.value);
    }
    const hasChanged =
      uMinimumDistance.value !== minimum || uMaximumDistance.value !== maximum;
    uMinimumDistance.value = minimum;
    uMaximumDistance.value = maximum;
    return hasChanged;
  }
}

const isSameTopology = (
  existing: GroupEntry,
  casters: CasterEntry[],
  topologyVersions: number[],
) => {
  if (casters.length !== existing.casters.length) return false;
  for (let index = 0; index < casters.length; index++) {
    if (casters[index] !== existing.casters[index]) return false;
    if (topologyVersions[index] !== existing.topologyVersions[index])
      return false;
  }
  return true;
};

const getNearDistance = (box: Box3, direction: Box3["min"]) => {
  const { min, max } = box;
  const { x, y, z } = direction;
  const nearX = (x >= 0 ? min.x : max.x) * x;
  const nearY = (y >= 0 ? min.y : max.y) * y;
  const nearZ = (z >= 0 ? min.z : max.z) * z;
  return nearX + nearY + nearZ;
};

const getFarDistance = (box: Box3, direction: Box3["min"]) => {
  const { min, max } = box;
  const { x, y, z } = direction;
  const farX = (x >= 0 ? max.x : min.x) * x;
  const farY = (y >= 0 ? max.y : min.y) * y;
  const farZ = (z >= 0 ? max.z : min.z) * z;
  return farX + farY + farZ;
};
