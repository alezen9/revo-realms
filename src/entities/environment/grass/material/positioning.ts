import { hash, instanceIndex, mix, smoothstep, uv, vec3 } from "three/tsl";
import { config, uniforms } from "../grassConfig";
import type { GrassCompute } from "../compute/GrassCompute";
import { getBladeLocalOffset } from "../compute/blade";
import { unpackBladeLean, unpackBladeScale } from "../grassData";

const { CLUMP_COUNT, BLADE_HEIGHT, BEND_CONTROL_POINT } = config;

export const getGrassPositioning = (compute: GrassCompute) => {
  const bladeIndex = compute.visibleIndices.element(instanceIndex);
  const clumpIndex = bladeIndex.mod(CLUMP_COUNT);
  const bladeSlot = bladeIndex.div(CLUMP_COUNT);

  const clumpRoot = compute.clumpRoots.element(clumpIndex);
  const blade = compute.blades.element(bladeIndex);

  const leanXZ = unpackBladeLean(blade).toVar();
  const bladeScale = unpackBladeScale(blade).toVar();
  const scaleY = bladeScale.x;
  const windProjection = bladeScale.y;
  const dryness = clumpRoot.w;

  const bladeLocalOffset = getBladeLocalOffset(bladeSlot, clumpIndex).toVar();
  const rootXZ = clumpRoot.xy.add(bladeLocalOffset);
  const worldPosition = vec3(rootXZ.x, clumpRoot.z, rootXZ.y).toVar();

  const bladeUv = uv();
  const bladeHeight = bladeUv.y;
  const bladeHeightSquared = bladeHeight.mul(bladeHeight);
  const bladeHash = hash(bladeIndex);

  const playerOffset = rootXZ.sub(uniforms.uPlayerPosition.xz);
  const playerDistanceSquared = playerOffset.dot(playerOffset);

  const widthDistanceFactor = smoothstep(
    uniforms.uWidthNearRadius.mul(uniforms.uWidthNearRadius),
    uniforms.uWidthFarRadius.mul(uniforms.uWidthFarRadius),
    playerDistanceSquared,
  );

  const distanceWidthGain = mix(1, uniforms.uWidthFarGain, widthDistanceFactor);

  const bladeWidth = uniforms.uBladeWidth.mul(distanceWidthGain);

  const bladeWidthScale = mix(0.6, 1.6, bladeHash).mul(bladeWidth);

  const scaleNode = vec3(bladeWidthScale, scaleY, 1);

  const spriteRotationNoise = bladeHash.mul(31.7).fract().mul(2).sub(1);

  const spriteRotation = spriteRotationNoise.mul(
    uniforms.uSpriteRotationRandomness,
  );

  const bendVariation = dryness.add(bladeHash).sub(1).mul(0.25);
  const baseBending = bendVariation
    .mul(uniforms.uBaseBending)
    .mul(bladeHeightSquared);

  const rotationNode = spriteRotation.add(baseBending);

  const bladeLength = scaleY.mul(BLADE_HEIGHT);
  const bendDrop = leanXZ
    .dot(leanXZ)
    .div(bladeLength.mul(2))
    .mul(uniforms.uBendDropStrength);

  const bendShape = bladeHeightSquared.mul(
    bladeHeight.mul(1 - BEND_CONTROL_POINT * 3).add(BEND_CONTROL_POINT * 3),
  );

  const bendOffset = vec3(leanXZ.x, bendDrop.negate(), leanXZ.y).mul(bendShape);

  const positionNode = worldPosition.add(bendOffset);

  return {
    scaleNode,
    rotationNode,
    positionNode,
    bladeLocalOffset,
    bladeUv,
    bladeHeight,
    bladeHash,
    playerDistanceSquared,
    worldPosition,
    dryness,
    scaleY,
    windProjection,
    bendShape,
  };
};
