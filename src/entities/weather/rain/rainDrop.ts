import { Fn, hash, mix } from "three/tsl";
import type { Node } from "three/webgpu";
import { config } from "./rainConfig";

const { POOL_SIZE, FALL_SPEED, FALL_SPEED_VARIATION } = config;
const MIN_FALL_SPEED = FALL_SPEED * (1 - FALL_SPEED_VARIATION);
const MAX_FALL_SPEED = FALL_SPEED * (1 + FALL_SPEED_VARIATION);

export const computeDropFallSpeed = Fn<
  [dropIndex: Node<"uint">],
  Node<"float">
>(([dropIndex]) => {
  const speedSeed = dropIndex.add(POOL_SIZE * 4);
  const speedRoll = hash(speedSeed);
  return mix(MIN_FALL_SPEED, MAX_FALL_SPEED, speedRoll);
});
