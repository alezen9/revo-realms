import type { ComputeNode, StorageBufferNode } from "three/webgpu";
import { ShadowCasterGroup } from "./casters/ShadowCasterGroup";
import {
  shadowCasters,
  type CasterEntry,
  type ShadowLayerKind,
} from "./casters/ShadowCasters";
import { packGroupContent } from "./casters/shadowClusters";
import type { ShadowPageCache } from "./pages/ShadowPageCache";
import { ShadowClusterCulling } from "./raster/ShadowClusterCulling";

type GroupEntry = {
  casters: CasterEntry[];
  topologyVersions: number[];
  group: ShadowCasterGroup;
};

export class ShadowLayer {
  readonly culling;
  private readonly groups = new Map<string, GroupEntry>();

  constructor(
    readonly kind: ShadowLayerKind,
    readonly cache: ShadowPageCache,
    wantedPages: StorageBufferNode<"uint">,
  ) {
    this.culling = new ShadowClusterCulling(kind, cache, wantedPages);
  }

  collect(
    nodes: ComputeNode[],
    hasSunChanged: boolean,
    hasTopologyChanged: boolean,
  ) {
    const { cache, groups } = this;
    if (hasTopologyChanged) this.syncGroups();
    for (const { group } of groups.values()) group.syncMatrices(hasSunChanged);

    // reset before the bounds, marks right after them: measured 0.13 ms faster
    cache.collectLayerStart(nodes);
    for (const { group } of groups.values()) {
      group.collectBounds(nodes);
      group.collectMarks(nodes);
    }
    cache.collectAllocation(nodes);
    for (const { group } of groups.values()) group.collectRaster(nodes);
  }

  syncGroups() {
    const castersByKey = new Map<string, CasterEntry[]>();
    for (const caster of shadowCasters.casters) {
      if (caster.type !== this.kind) continue;
      const hasCustomNodes = Boolean(caster.positionNode || caster.getMaskUv);
      const key = hasCustomNodes ? caster.mesh.uuid : "shared";
      const casters = castersByKey.get(key);
      if (casters) casters.push(caster);
      else castersByKey.set(key, [caster]);
    }
    for (const [key, casters] of castersByKey) {
      const existing = this.groups.get(key);
      const topologyVersions = casters.map(
        ({ topologyVersion }) => topologyVersion,
      );
      if (existing && hasSameTopology(existing, casters, topologyVersions))
        continue;
      const content = packGroupContent(casters);
      if (existing?.group.setContent(content)) {
        existing.casters = casters;
        existing.topologyVersions = topologyVersions;
        continue;
      }
      const group = new ShadowCasterGroup(this, content);
      this.groups.set(key, { casters, topologyVersions, group });
      existing?.group.dispose();
    }
  }
}

const hasSameTopology = (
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
