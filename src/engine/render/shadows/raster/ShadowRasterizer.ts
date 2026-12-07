import type { Box3 } from "three";
import type { ComputeNode } from "three/webgpu";
import { packGroupContent } from "../casters/groupContent";
import { ShadowCasterGroup } from "../casters/ShadowCasterGroup";
import { shadowCasters, type CasterEntry } from "../casters/ShadowCasters";
import type { DynamicPageTouches } from "../layers/DynamicPageTouches";
import type { ShadowLayer } from "../layers/ShadowLayer";
import { shadowClipmap } from "../pages/ShadowClipmap";

type GroupEntry = {
  casters: CasterEntry[];
  topologyVersions: number[];
  group: ShadowCasterGroup;
};

export class ShadowRasterizer {
  private readonly staticGroups = new Map<string, GroupEntry>();
  private readonly dynamicGroups = new Map<string, GroupEntry>();

  constructor(
    private readonly staticLayer: ShadowLayer,
    private readonly dynamicLayer: ShadowLayer,
    private readonly touches: DynamicPageTouches,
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
    const { staticLayer, dynamicLayer } = this;
    const hasStaticRangeChanged = this.syncDepthRange(
      staticLayer,
      terrainBounds,
      hasSunChanged,
    );
    this.syncDepthRange(dynamicLayer, terrainBounds, true);
    return { ...changes, hasStaticRangeChanged };
  }

  collectStatic(nodes: ComputeNode[]) {
    for (const { group } of this.staticGroups.values()) {
      group.collectBounds(nodes);
      group.collectWork(nodes);
    }
  }

  collectDynamicBounds(nodes: ComputeNode[]) {
    for (const { group } of this.dynamicGroups.values())
      group.collectBounds(nodes);
  }

  collectDynamicWork(nodes: ComputeNode[]) {
    for (const { group } of this.dynamicGroups.values())
      group.collectWork(nodes);
  }

  dispose() {
    for (const { group } of this.staticGroups.values()) group.dispose();
    for (const { group } of this.dynamicGroups.values()) group.dispose();
    this.staticGroups.clear();
    this.dynamicGroups.clear();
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
    this.syncGroups(this.staticGroups, staticCasters, this.staticLayer);
    this.syncGroups(this.dynamicGroups, dynamicCasters, this.dynamicLayer);
  }

  private syncGroups(
    groups: Map<string, GroupEntry>,
    castersByKey: Map<string, CasterEntry[]>,
    layer: ShadowLayer,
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
      const touches = layer.kind === "dynamic" ? this.touches : undefined;
      const group = new ShadowCasterGroup(layer, content, touches);
      groups.set(key, { casters, topologyVersions, group });
      existing?.group.dispose();
    }
  }

  private syncDepthRange(
    layer: ShadowLayer,
    terrain: Box3,
    canShrink: boolean,
  ) {
    const direction = shadowClipmap.uShadowDirection.value;
    let minimum = getNearDistance(terrain, direction);
    let maximum = getFarDistance(terrain, direction);
    let biasedMaximum = maximum;
    for (const caster of shadowCasters.casters) {
      if (caster.type !== layer.kind || caster.bounds.isEmpty()) continue;
      const far = getFarDistance(caster.bounds, direction);
      const near = getNearDistance(caster.bounds, direction);
      minimum = Math.min(minimum, near);
      maximum = Math.max(maximum, far);
      biasedMaximum = Math.max(biasedMaximum, far + caster.depthBias);
    }
    minimum = Math.floor(minimum);
    maximum = Math.max(Math.ceil(maximum) + 1, Math.floor(biasedMaximum) + 1);
    const { uMinimumDistance, uMaximumDistance } = layer;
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
