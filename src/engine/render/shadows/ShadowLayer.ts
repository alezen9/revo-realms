import type { ComputeNode } from "three/webgpu";
import { ShadowCasterGroup } from "./casters/ShadowCasterGroup";
import {
  shadowCasters,
  type CasterEntry,
  type ShadowCasterChanges,
  type ShadowLayerKind,
} from "./casters/ShadowCasters";
import { packGroupContent } from "./casters/shadowClusters";
import type { ShadowView } from "./pages/ShadowClipmap";
import type { ShadowPageAllocation } from "./pages/ShadowPageCache";
import type { ShadowPageRequests } from "./pages/ShadowPageRequests";
import { ShadowClusterCulling } from "./raster/ShadowClusterCulling";

type GroupEntry = {
  casters: CasterEntry[];
  topologyVersions: number[];
  group: ShadowCasterGroup;
};

export class ShadowLayer {
  readonly kind: ShadowLayerKind;
  readonly culling;
  private readonly groups = new Map<string, GroupEntry>();

  constructor(
    readonly allocation: ShadowPageAllocation,
    readonly requests: ShadowPageRequests,
  ) {
    this.kind = allocation.kind;
    this.culling = new ShadowClusterCulling(allocation);
  }

  prepare() {
    this.updateGroups();
  }

  collect(
    nodes: ComputeNode[],
    view: ShadowView,
    casters: ShadowCasterChanges,
  ) {
    const { kind, groups, requests, allocation } = this;
    if (casters.hasTopologyChanged) this.updateGroups();
    for (const { group } of groups.values())
      group.syncMatrices(view.hasSunChanged);

    // reset before the bounds, marks right after them: measured 0.13 ms faster
    requests.collect(nodes, kind);
    for (const { group } of groups.values()) {
      group.collectBounds(nodes);
      group.collectRequests(nodes);
    }

    allocation.collect(nodes, view, casters);

    for (const { group } of groups.values()) group.collectRaster(nodes);
  }

  private updateGroups() {
    const castersByKey = new Map<string, CasterEntry[]>();
    for (const caster of shadowCasters.casters) {
      if (caster.type !== this.kind) continue;
      // a position node is compiled into the group kernels, so it needs its own group
      const key = caster.positionNode ? caster.mesh.uuid : "shared";
      const casters = castersByKey.get(key);
      if (casters) casters.push(caster);
      else castersByKey.set(key, [caster]);
    }
    for (const [key, casters] of castersByKey) {
      const existing = this.groups.get(key);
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
      const group = new ShadowCasterGroup(this, content);
      this.groups.set(key, { casters, topologyVersions, group });
      existing?.group.dispose();
    }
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
