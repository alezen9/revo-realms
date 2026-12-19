import { StorageBufferAttribute } from "three/webgpu";
import { storage, uniform } from "three/tsl";
import {
  SHADOW_DYNAMIC_CAPACITY,
  SHADOW_PAGE_TEXELS,
  SHADOW_POOL_CAPACITY,
} from "../shadowConfig";

export const PAGE_TEXEL_COUNT = SHADOW_PAGE_TEXELS ** 2;
const DEPTH_CAPACITY = SHADOW_POOL_CAPACITY + SHADOW_DYNAMIC_CAPACITY;
export const FLAG_START = DEPTH_CAPACITY * PAGE_TEXEL_COUNT;

export const createDepthPool = () => {
  const count = FLAG_START + DEPTH_CAPACITY;
  const attribute = new StorageBufferAttribute(new Uint32Array(count), 1);
  attribute.name = "Shadow depth";
  return {
    depth: storage(attribute, "uint", count).toAtomic(),
    readDepth: createReadView(attribute, "uint"),
    uMinimumDistance: uniform(-8),
    uMaximumDistance: uniform(64),
  };
};

export const createReadView = <T extends "uint" | "uvec4">(
  attribute: StorageBufferAttribute,
  type: T,
) => storage(attribute, type, attribute.count).toReadOnly();
