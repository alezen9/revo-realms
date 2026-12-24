import { realmConfig } from "../realmConfig";
import { assets } from "../../engine/assets/Assets";

const { HALF_MAP_SIZE, MAP_SIZE } = realmConfig;

// one bit per texel -> is water
const { waterMask } = assets.resources;
const texelsPerSide = Math.sqrt(waterMask.length * 8);
const texelsPerMeter = texelsPerSide / MAP_SIZE;

export const isWaterAt = (x: number, z: number) => {
  const column = Math.floor((x + HALF_MAP_SIZE) * texelsPerMeter);
  const row = Math.floor((z + HALF_MAP_SIZE) * texelsPerMeter);
  const index = row * texelsPerSide + column;
  return (waterMask[index >> 3] & (1 << (index & 7))) !== 0;
};
