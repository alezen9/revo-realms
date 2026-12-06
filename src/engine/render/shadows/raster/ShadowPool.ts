import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
} from "three/webgpu";
import {
  atomicStore,
  float,
  Fn,
  If,
  localId,
  Loop,
  storage,
  uint,
  uniform,
  workgroupId,
} from "three/tsl";
import type { ShadowJobSource } from "../pages/ShadowPages";
import { SHADOW_PAGE_TEXELS } from "../shadowConfig";

export const PAGE_TEXEL_COUNT = SHADOW_PAGE_TEXELS ** 2;
export const DEPTH_SCALE = 16777215;
const CLEAR_WORKGROUP_SIZE = 256;
const CLEAR_WORKGROUPS = 128;
const createDepthNode = (attribute: StorageBufferAttribute) =>
  storage(attribute, "uint", attribute.count).toAtomic();
const createJobReadNode = ({ attribute, length }: ShadowJobSource) =>
  storage(attribute, "uvec4", length).toReadOnly();
type DepthNode = ReturnType<typeof createDepthNode>;
type PageJobsNode = ReturnType<typeof createJobReadNode>;

const clearPages = Fn<
  [
    depth: DepthNode,
    casterFlagBase: Node<"uint">,
    pageJobs: PageJobsNode,
    jobCount: Node<"uint">,
    jobOffset: Node<"uint">,
  ],
  void
>(([depth, casterFlagBase, pageJobs, jobCount, jobOffset]) => {
  Loop(
    {
      start: workgroupId.x,
      end: jobCount,
      type: "uint",
      update: CLEAR_WORKGROUPS,
    },
    ({ i: jobLoopIndex }) => {
      const job = pageJobs.element(jobLoopIndex.add(jobOffset));
      const pageBase = job.y.mul(PAGE_TEXEL_COUNT).toVar();
      If(localId.x.equal(0), () => {
        atomicStore(depth.element(casterFlagBase.add(job.y)), 0);
      });
      Loop(
        {
          start: localId.x,
          end: uint(PAGE_TEXEL_COUNT),
          type: "uint",
          update: CLEAR_WORKGROUP_SIZE,
        },
        ({ i: texel }) => {
          atomicStore(depth.element(pageBase.add(texel)), DEPTH_SCALE);
        },
      );
    },
  );
});

export class ShadowPool {
  readonly minimumDistance = uniform(-8);
  readonly maximumDistance = uniform(64);
  readonly isReady = uniform(0);
  readonly casterFlagBase: number;
  readonly depthNode;
  private readonly attribute: StorageBufferAttribute;
  private readonly readDepthNode;
  private readonly clearNode;

  constructor(
    capacity: number,
    readonly jobs: ShadowJobSource,
    label: string,
  ) {
    this.casterFlagBase = capacity * PAGE_TEXEL_COUNT;
    this.attribute = new StorageBufferAttribute(
      new Uint32Array(this.casterFlagBase + capacity),
      1,
    );
    this.attribute.name = `${label} depth`;
    this.depthNode = createDepthNode(this.attribute);
    this.readDepthNode = storage(
      this.attribute,
      "uint",
      this.attribute.count,
    ).toReadOnly();
    this.clearNode = clearPages(
      this.depthNode,
      uint(this.casterFlagBase),
      createJobReadNode(jobs),
      jobs.count,
      uint(jobs.offset),
    ).compute(CLEAR_WORKGROUPS * CLEAR_WORKGROUP_SIZE, [CLEAR_WORKGROUP_SIZE]);
    this.clearNode.name = `${label} clear`;
  }

  collectClear(nodes: ComputeNode[]) {
    nodes.push(this.clearNode);
    this.isReady.value = 1;
  }

  hasCasters = Fn<[slot: Node<"uint">], Node<"bool">>(([slot]) =>
    this.readDepthNode.element(slot.add(this.casterFlagBase)).notEqual(0),
  );

  loadDepth = Fn<[slot: Node<"uint">, texel: Node<"uvec2">], Node<"float">>(
    ([slot, texel]) => {
      const depthIndex = slot
        .mul(PAGE_TEXEL_COUNT)
        .add(texel.y.mul(SHADOW_PAGE_TEXELS))
        .add(texel.x);
      return float(this.readDepthNode.element(depthIndex)).div(DEPTH_SCALE);
    },
  );

  dispose() {
    this.clearNode.dispose();
    this.attribute.dispose();
  }
}
