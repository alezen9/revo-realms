import type { Assets } from "../../engine/assets/Assets";

import { realmConfig } from "../realmConfig";

export const isWaterAt = (assets: Assets, x: number, z: number) => {
  const { HALF_MAP_SIZE, MAP_SIZE } = realmConfig;
  const bits = assets.resources.waterMask;
  const resolution = Math.sqrt(bits.length * 8);
  const column = Math.floor(((x + HALF_MAP_SIZE) / MAP_SIZE) * resolution);
  const row = Math.floor(((z + HALF_MAP_SIZE) / MAP_SIZE) * resolution);
  const index = row * resolution + column;
  return (bits[index >> 3] & (1 << (index & 7))) !== 0;
};
