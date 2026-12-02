import { exp, float, Fn, If, PI, texture, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../systems";

const CELL_SIZE_IN_METERS = 0.35;
const RING_RADIUS_IN_CELLS = 0.5;
const CYCLES_PER_SECOND = 1.5;
const INTENSITY_RATE_IN_MILLIMETERS_PER_HOUR = 6;
const NOISE_ATLAS_TEXELS = 512;
const SECOND_LAYER_OFFSET = vec2(0.5, 0.37);
const RIPPLE_STRENGTH = 0.35;

export const computeRainRippleSlope = Fn<
  [worldXZ: Node<"vec2">, time: Node<"float">, rate: Node<"float">],
  Node<"vec2">
>(([worldXZ, time, rate]) => {
  const slope = vec2(0).toVar();
  If(rate.greaterThan(0), () => {
    const rateExponent = rate
      .div(INTENSITY_RATE_IN_MILLIMETERS_PER_HOUR)
      .negate();
    const intensity = float(1).sub(exp(rateExponent));
    const doubleIntensity = intensity.mul(2);
    const firstWeight = doubleIntensity.clamp();
    const secondWeight = doubleIntensity.sub(1).clamp();
    const firstLayer = computeRippleLayer(
      worldXZ,
      time,
      firstWeight,
      vec2(0),
      float(0),
    );
    const secondLayer = computeRippleLayer(
      worldXZ,
      time,
      secondWeight,
      SECOND_LAYER_OFFSET,
      float(0.5),
    );
    const firstSlope = firstLayer.mul(firstWeight);
    const secondSlope = secondLayer.mul(secondWeight);
    const layeredSlope = firstSlope.add(secondSlope);
    slope.assign(layeredSlope.mul(RIPPLE_STRENGTH));
  });
  return slope;
});

const computeRippleLayer = Fn<
  [
    worldXZ: Node<"vec2">,
    time: Node<"float">,
    weight: Node<"float">,
    layerOffset: Node<"vec2">,
    timeShift: Node<"float">,
  ],
  Node<"vec2">
>(([worldXZ, time, weight, layerOffset, timeShift]) => {
  const cellPosition = worldXZ.div(CELL_SIZE_IN_METERS).add(layerOffset);
  const cell = cellPosition.floor();
  const local = cellPosition.sub(cell);
  const atlasUv = cell.add(0.5).div(NOISE_ATLAS_TEXELS);
  const baseLevel = float(0);
  const atlasTexel = texture(assets.resources.noiseAtlas, atlasUv);
  const cellNoise = atlasTexel.level(baseLevel);
  const timeOffset = cellNoise.b.mul(37).fract();
  const jitterX = cellNoise.r.mul(53).fract();
  const jitterY = cellNoise.g.mul(71).fract();
  const dropCenter = vec2(jitterX, jitterY).mul(0.5).add(0.25);
  const offset = local.sub(dropCenter);
  const distance = offset.length();
  const distanceShare = distance.div(RING_RADIUS_IN_CELLS);
  const ringReach = float(1).sub(distanceShare).clamp();
  const safeDistance = distance.max(0.0001);
  const direction = offset.div(safeDistance);

  const cycle = time.mul(CYCLES_PER_SECOND).add(timeOffset).add(timeShift);
  const dropProgress = cycle.fract();
  const ringPhase = dropProgress.sub(1).add(ringReach);
  const weightedStart = weight.mul(0.8);
  const dropStrength = float(0.2).add(weightedStart).sub(dropProgress).clamp();
  const ringWave = ringPhase.mul(9).clamp(0, 3).mul(PI).sin();
  const ringHeight = dropStrength.mul(ringReach).mul(ringWave);
  return direction.mul(ringHeight);
});
