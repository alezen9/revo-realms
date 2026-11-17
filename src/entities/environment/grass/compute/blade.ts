import { Vector2 } from "three";
import {
  Fn,
  hash,
  inverseSqrt,
  mix,
  uint,
  uniformArray,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { config, uniforms } from "../grassConfig";

const {
  BLADE_HEIGHT,
  BLADES_PER_CLUMP,
  CLUMP_LOCAL_RADIUS,
  BLADE_HEIGHT_VARIATION,
  MAX_LEAN_PER_BLADE_LENGTH,
} = config;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const CLUMP_ORIENTATION_COUNT = 4;

const BLADE_LOCAL_OFFSETS: Vector2[] = [];
for (
  let index = 0;
  index < CLUMP_ORIENTATION_COUNT * BLADES_PER_CLUMP;
  index++
) {
  const orientation = Math.floor(index / BLADES_PER_CLUMP);
  const bladeSlot = index % BLADES_PER_CLUMP;
  const discRadius = Math.sqrt((bladeSlot + 0.5) / BLADES_PER_CLUMP);
  const discAngle = bladeSlot * GOLDEN_ANGLE + orientation * Math.PI * 0.5;
  const offset = new Vector2(Math.cos(discAngle), Math.sin(discAngle));
  BLADE_LOCAL_OFFSETS.push(
    offset.multiplyScalar(discRadius * CLUMP_LOCAL_RADIUS),
  );
}
const bladeLocalOffsets = uniformArray<"vec2">(BLADE_LOCAL_OFFSETS, "vec2");

export const computeClumpHeight = Fn<
  [maskGrowth: Node<"float">, lushness: Node<"float">],
  Node<"float">
>(([maskGrowth, lushness]) => {
  const patchHeight = mix(
    uniforms.uBladeMinScale,
    uniforms.uBladeMaxScale,
    lushness,
  );
  return maskGrowth.mul(patchHeight);
});

export const computeBladeScale = Fn<
  [clumpHeight: Node<"float">, bladeIndex: Node<"uint">],
  Node<"float">
>(([clumpHeight, bladeIndex]) => {
  const heightRoll = hash(bladeIndex.add(7919));
  const heightVariation = mix(
    1 - BLADE_HEIGHT_VARIATION,
    1 + BLADE_HEIGHT_VARIATION,
    heightRoll,
  );
  return clumpHeight.mul(heightVariation);
});

export const getBladeLocalOffset = Fn<
  [bladeSlot: Node<"uint">, clumpIndex: Node<"uint">],
  Node<"vec2">
>(([bladeSlot, clumpIndex]) => {
  const orientationRoll = hash(clumpIndex.add(8371));
  const orientation = uint(orientationRoll.mul(CLUMP_ORIENTATION_COUNT));
  const offsetIndex = orientation.mul(BLADES_PER_CLUMP).add(bladeSlot);
  return bladeLocalOffsets.element(offsetIndex);
});

export const computeWindResponse = Fn<
  [bladeScale: Node<"float">],
  Node<"float">
>(([bladeScale]) => {
  const relativeHeight = bladeScale.div(uniforms.uBladeMaxScale).clamp();
  return relativeHeight.mul(relativeHeight);
});

export const computeRestLean = Fn<
  [
    clumpRadial: Node<"vec2">,
    bladeScale: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([clumpRadial, bladeScale, bladeSeed]) => {
  const tuftSpread = clumpRadial.mul(uniforms.uTuftSpread);
  const droopDirection = vec2(
    bladeSeed.mul(73.1).fract(),
    bladeSeed.mul(19.7).fract(),
  ).sub(0.5);
  const bladeDroop = droopDirection
    .mul(droopDirection.length())
    .mul(uniforms.uBladeDroop);
  return tuftSpread.add(bladeDroop).mul(bladeScale);
});

export const computeLeanLimit = Fn<
  [pushXZ: Node<"vec2">, bladeScale: Node<"float">],
  Node<"float">
>(([pushXZ, bladeScale]) => {
  const maxLean = bladeScale.mul(BLADE_HEIGHT * MAX_LEAN_PER_BLADE_LENGTH);
  const pushPerMaxLeanSquared = pushXZ.dot(pushXZ).div(maxLean.mul(maxLean));
  return inverseSqrt(pushPerMaxLeanSquared.add(1));
});
