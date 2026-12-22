import type { ComputeNode } from "three/webgpu";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import { ShadowClusterCulling } from "../raster/ShadowClusterCulling";
import { ShadowRasterQueue } from "../raster/ShadowRasterQueue";
import { ShadowCasterGroup } from "./ShadowCasterGroup";
import { shadowCasters, type CasterEntry } from "./ShadowCasters";
import { packGroupContent } from "./shadowClusters";

// casters drawn with the same shader share one group
export class ShadowCasterGroups {
  readonly culling;
  readonly queue = new ShadowRasterQueue();
  private readonly groups: ShadowCasterGroup[] = [];

  constructor(readonly cache: ShadowPageCache) {
    this.culling = new ShadowClusterCulling(this.queue, cache);
  }

  collectBounds(nodes: ComputeNode[]) {
    for (const group of this.groups) group.collectBounds(nodes);
  }

  collectMarks(nodes: ComputeNode[]) {
    for (const group of this.groups) group.collectMarks(nodes);
  }

  collectRaster(nodes: ComputeNode[]) {
    for (const group of this.groups) group.collectRaster(nodes);
  }

  sync() {
    const castersByKey = new Map<string, CasterEntry[]>();
    for (const caster of shadowCasters.casters) {
      const hasCustomNodes = Boolean(caster.positionNode || caster.getMaskUv);
      const key = hasCustomNodes ? caster.mesh.uuid : "shared";
      const casters = castersByKey.get(key);
      if (casters) casters.push(caster);
      else castersByKey.set(key, [caster]);
    }
    for (const group of this.groups) group.dispose();
    this.groups.length = 0;
    for (const casters of castersByKey.values())
      this.groups.push(new ShadowCasterGroup(this, packGroupContent(casters)));
  }
}
