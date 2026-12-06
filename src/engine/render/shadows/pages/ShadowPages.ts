import type { Box3, Texture } from "three";
import {
  StorageBufferAttribute,
  type ComputeNode,
  type Node,
  type StorageBufferNode,
  type WebGPURenderer,
} from "three/webgpu";
import { Fn, storage, uint, uniform, uvec4 } from "three/tsl";
import { TOOLING_FLAGS } from "../../../debug/toolingFlags";
import type { ShadowPageStats } from "../../../debug/monitoring/monitoringTypes";
import {
  SHADOW_DYNAMIC_CAPACITY,
  SHADOW_PAGE_COUNT,
  SHADOW_POOL_CAPACITY,
} from "../shadowConfig";
import { ShadowDynamicPageJobs } from "./dynamicPageJobs";
import { ShadowPageRequests } from "./pageRequests";
import { ShadowStaticPageJobs } from "./staticPageJobs";
import type { ShadowClipmap } from "./ShadowClipmap";

const DYNAMIC_JOB_OFFSET = SHADOW_POOL_CAPACITY;
const JOB_COUNT = DYNAMIC_JOB_OFFSET + SHADOW_DYNAMIC_CAPACITY;
const READBACK_INTERVAL_MS = 1000;

type PageInputs = {
  depth: Texture;
  softReceiver: Texture;
  filterRadiusTexels?: Node<"float">;
};

type PageJob = {
  pageTableIndex: Node<"uint">;
  slot: Node<"uint">;
  coordinate: Node<"uvec2">;
};

export type ShadowJobSource = {
  attribute: StorageBufferAttribute;
  length: number;
  offset: number;
  maxCount: number;
  count: Node<"uint">;
};

export type ShadowPageStorage = {
  clipmap: ShadowClipmap;
  activeFrame: Node<"uint">;
  pageSlots: StorageBufferNode<"uint">;
  slotPages: StorageBufferNode<"uvec4">;
  slotState: StorageBufferNode<"uvec4">;
  writeJob: (index: Node<"uint">, job: PageJob) => void;
  dynamicOffset: number;
  findStaticPage: (
    key: Node<"uint">,
    coordinate: Node<"uvec2">,
  ) => [Node<"uint">, Node<"bool">];
};

type LevelStats = { requested: number; admitted: number; dropped: number };

type PageStats = ShadowPageStats & {
  staticRendered: number;
  dynamicTouched: number;
  dynamicDropped: number;
  staticByLevel: LevelStats[];
  dynamicByLevel: LevelStats[];
};

export class ShadowPages {
  readonly stats: PageStats = {
    needed: 0,
    capacity: SHADOW_POOL_CAPACITY,
    missing: 0,
    dynamic: 0,
    dynamicCapacity: SHADOW_DYNAMIC_CAPACITY,
    staticRendered: 0,
    dynamicTouched: 0,
    dynamicDropped: 0,
    staticByLevel: [],
    dynamicByLevel: [],
  };
  private readonly tableAttribute = new StorageBufferAttribute(
    new Uint32Array(SHADOW_PAGE_COUNT),
    1,
  );
  private readonly slotPagesAttribute = new StorageBufferAttribute(
    new Uint32Array(SHADOW_POOL_CAPACITY * 4),
    4,
  );
  // active generation, dynamic frame, dynamic slot + 1, static redraw job + 1
  private readonly slotStateAttribute = new StorageBufferAttribute(
    new Uint32Array(SHADOW_POOL_CAPACITY * 4),
    4,
  );
  private readonly jobsAttribute = new StorageBufferAttribute(
    new Uint32Array(JOB_COUNT * 4),
    4,
  );
  private readonly activeFrame = uniform(0, "uint");
  private readonly pageSlots = storage(
    this.tableAttribute,
    "uint",
    SHADOW_PAGE_COUNT,
  );
  private readonly slotPages = storage(
    this.slotPagesAttribute,
    "uvec4",
    SHADOW_POOL_CAPACITY,
  );
  private readonly slotState = storage(
    this.slotStateAttribute,
    "uvec4",
    SHADOW_POOL_CAPACITY,
  );
  private readonly requests;
  private readonly staticJobs;
  private readonly dynamicPageJobs;
  readonly allocatedJobs: ShadowJobSource;
  readonly dynamicJobs: ShadowJobSource;
  private isReadingStats = false;
  private hasDispatchedResidency = false;
  private nextReadbackTime = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly clipmap: ShadowClipmap,
    { depth, softReceiver, filterRadiusTexels }: PageInputs,
  ) {
    this.tableAttribute.name = "Shadow page slots";
    this.slotPagesAttribute.name = "Shadow slot coordinates and generation";
    this.slotStateAttribute.name = "Shadow slot activity and dynamic slots";
    this.jobsAttribute.name = "Shadow page jobs";
    const pageJobs = storage(this.jobsAttribute, "uvec4", JOB_COUNT);
    const pageStorage: ShadowPageStorage = {
      clipmap,
      activeFrame: this.activeFrame,
      pageSlots: this.pageSlots,
      slotPages: this.slotPages,
      slotState: this.slotState,
      writeJob: (index, { pageTableIndex, slot, coordinate }) => {
        pageJobs.element(index).assign(uvec4(pageTableIndex, slot, coordinate));
      },
      dynamicOffset: DYNAMIC_JOB_OFFSET,
      findStaticPage: this.findStaticPage,
    };
    this.requests = new ShadowPageRequests(
      clipmap,
      depth,
      softReceiver,
      filterRadiusTexels,
    );
    this.staticJobs = new ShadowStaticPageJobs(
      pageStorage,
      this.requests.bits.node,
    );
    this.dynamicPageJobs = new ShadowDynamicPageJobs(pageStorage);
    this.allocatedJobs = this.createJobSource(
      0,
      SHADOW_POOL_CAPACITY,
      this.staticJobs.allocatedCount,
    );
    this.dynamicJobs = this.createJobSource(
      DYNAMIC_JOB_OFFSET,
      SHADOW_DYNAMIC_CAPACITY,
      this.dynamicPageJobs.allocatedCount,
    );
  }

  collectRequestNodes(nodes: ComputeNode[], shouldRequestPages: boolean) {
    if (!shouldRequestPages && this.hasDispatchedResidency) return;
    this.requests.update(this.clipmap.drawingBufferSize);
    nodes.push(this.requests.resetNode, this.requests.requestNode);
  }

  collectResidencyNodes(
    nodes: ComputeNode[],
    shouldRequestPages: boolean,
    staticInvalidationBounds: readonly Box3[],
  ) {
    const hasFullInvalidation = this.clipmap.takePageInvalidation();
    if (this.hasDispatchedResidency) this.refreshStatsOnInterval();
    if (
      this.hasDispatchedResidency &&
      !shouldRequestPages &&
      !hasFullInvalidation &&
      staticInvalidationBounds.length === 0
    )
      return false;
    this.activeFrame.value = this.clipmap.frame.value;
    this.staticJobs.updateInvalidation(
      hasFullInvalidation ? [] : staticInvalidationBounds,
    );
    nodes.push(...this.staticJobs.nodes);
    this.hasDispatchedResidency = true;
    return true;
  }

  collectDynamicPrepareNodes(nodes: ComputeNode[]) {
    nodes.push(this.dynamicPageJobs.resetNode);
  }

  collectDynamicJobsNodes(nodes: ComputeNode[]) {
    nodes.push(...this.dynamicPageJobs.nodes);
  }

  markDynamicPage = Fn<[key: Node<"uint">, coordinate: Node<"uvec2">], void>(
    ([key, coordinate]) => {
      this.dynamicPageJobs.markPage(key, coordinate);
    },
    "void",
  );

  findRasterJob(
    key: Node<"uint">,
    coordinate: Node<"uvec2">,
    isDynamic: boolean,
  ) {
    const [slot, isResident] = this.findStaticPage(key, coordinate);
    const state = this.slotState.element(slot).toVar();
    const isActive = isResident.and(state.x.equal(this.activeFrame));
    if (isDynamic)
      return isActive
        .and(state.y.equal(this.clipmap.frame))
        .select(state.z, uint(0));
    return isActive.select(state.w, uint(0));
  }

  resolvePage(key: Node<"uint">, coordinate: Node<"uvec2">) {
    const record = this.lookupPage(key, coordinate).toVar();
    return {
      slot: record.x,
      dynamicSlot: record.y,
      isResident: record.z.notEqual(0),
      hasDynamic: record.w.notEqual(0),
    };
  }

  dispose() {
    this.requests.resetNode.dispose();
    this.requests.requestNode.dispose();
    this.requests.bits.attribute.dispose();
    this.staticJobs.dispose();
    this.dynamicPageJobs.dispose();
    this.tableAttribute.dispose();
    this.slotPagesAttribute.dispose();
    this.slotStateAttribute.dispose();
    this.jobsAttribute.dispose();
  }

  private createJobSource(
    offset: number,
    maxCount: number,
    count: Node<"uint">,
  ) {
    return {
      attribute: this.jobsAttribute,
      length: JOB_COUNT,
      offset,
      maxCount,
      count,
    };
  }

  private findStaticPage = (
    key: Node<"uint">,
    coordinate: Node<"uvec2">,
  ): [Node<"uint">, Node<"bool">] => {
    const slotPlusOne = this.pageSlots.element(key).toVar();
    const hasSlot = slotPlusOne.greaterThan(0);
    const slot = hasSlot.select(slotPlusOne.sub(1), uint(0)).toVar();
    const record = this.slotPages.element(slot).toVar();
    const isResident = hasSlot
      .and(record.x.equal(coordinate.x))
      .and(record.y.equal(coordinate.y))
      .and(record.z.equal(key))
      .and(record.w.equal(this.clipmap.pageGeneration))
      .toVar();
    return [slot, isResident];
  };

  private lookupPage = Fn<
    [key: Node<"uint">, coordinate: Node<"uvec2">],
    Node<"uvec4">
  >(([key, coordinate]) => {
    const [slot, isResident] = this.findStaticPage(key, coordinate);
    const state = this.slotState.element(slot).toVar();
    const hasDynamic = isResident
      .and(state.y.equal(this.clipmap.frame))
      .and(state.z.greaterThan(0));
    const dynamicSlot = hasDynamic.select(state.z.sub(1), uint(0));
    return uvec4(slot, dynamicSlot, uint(isResident), uint(hasDynamic));
  });

  private refreshStatsOnInterval() {
    if (
      (!TOOLING_FLAGS.monitoring && !TOOLING_FLAGS.debug) ||
      this.isReadingStats
    )
      return;
    const now = performance.now();
    if (now < this.nextReadbackTime) return;
    this.isReadingStats = true;
    this.nextReadbackTime = now + READBACK_INTERVAL_MS;
    this.refreshStats();
  }

  private async refreshStats() {
    try {
      const [staticStats, dynamic] = await Promise.all([
        this.staticJobs.readStats((attribute) =>
          this.renderer.getArrayBufferAsync(attribute),
        ),
        this.dynamicPageJobs.readStats((attribute) =>
          this.renderer.getArrayBufferAsync(attribute),
        ),
      ]);
      this.stats.needed = staticStats.needed;
      this.stats.missing = staticStats.needed - staticStats.active;
      this.stats.staticRendered = staticStats.allocated;
      this.stats.dynamic = dynamic.allocated;
      this.stats.dynamicTouched = dynamic.requested;
      this.stats.dynamicDropped = dynamic.requested - dynamic.allocated;
      this.stats.staticByLevel = staticStats.byLevel;
      this.stats.dynamicByLevel = dynamic.byLevel;
    } catch (error) {
      console.error("Shadow page stats readback failed", error);
    } finally {
      this.isReadingStats = false;
    }
  }
}
