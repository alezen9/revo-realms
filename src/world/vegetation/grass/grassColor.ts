import { Color, SRGBColorSpace } from "three";
import { float, Fn, mix, remapClamp, smoothstep, uniform } from "three/tsl";
import type { Node } from "three/webgpu";
import { weatherSystem } from "../../weather/WeatherSystem";

export const GRASS_NOISE_TILE_IN_METERS = 130;
export const GRASS_STARTS_AT_MASK = 0.25;
const WARM_FROM_NOISE = 0.6;
const STRAW_AMOUNT = 0.65;
const FROST_AMOUNT = 0.75;
const WET_DARKENING = 0.8;

const srgb = (r: number, g: number, b: number) =>
  uniform(new Color().setRGB(r, g, b, SRGBColorSpace));

export const grassColors = {
  uDark: srgb(0.155, 0.155, 0.075),
  uGreen: srgb(0.325, 0.365, 0.18),
  uTip: srgb(0.53, 0.505, 0.365),
  uWarm: srgb(0.66, 0.545, 0.39),
  uRust: srgb(0.38, 0.22, 0.13),
  uStraw: srgb(0.62, 0.53, 0.3),
  uFrost: srgb(0.82, 0.86, 0.9),
  uSnow: srgb(0.92, 0.94, 0.97),
  uGreenVariation: uniform(0.32),
  uTipAmount: uniform(0.22),
  uWarmAmount: uniform(0.48),
  uRustAmount: uniform(0.21),
};

// one soft noise drifts the meadow from green through rust to warm
export const computeGrassColor = Fn<[noise: Node<"float">], Node<"vec3">>(
  ([noise]) => {
    const green = mix(
      grassColors.uDark,
      grassColors.uGreen,
      mix(1, noise, grassColors.uGreenVariation),
    );
    // peaks halfway between green and warm
    const rustShare = noise
      .mul(float(1).sub(noise))
      .mul(4)
      .mul(grassColors.uRustAmount);
    const warmShare = remapClamp(noise, WARM_FROM_NOISE, 1).mul(
      grassColors.uWarmAmount,
    );
    return mix(
      mix(green, grassColors.uRust, rustShare),
      grassColors.uWarm,
      warmShare,
    );
  },
);

export const applyWeatherToGrass = Fn<
  [color: Node<"vec3">, along: Node<"float">],
  Node<"vec3">
>(([color, along]) => {
  const { uDryness, uWetness, uFrost, uSnowCover } = weatherSystem;
  const tipped = mix(
    color,
    grassColors.uTip,
    smoothstep(0.25, 1, along).mul(grassColors.uTipAmount),
  );
  const dry = mix(tipped, grassColors.uStraw, uDryness.mul(STRAW_AMOUNT));
  const wet = dry.mul(mix(1, WET_DARKENING, uWetness));
  const frostShare = uFrost.mul(smoothstep(0.45, 1, along)).mul(FROST_AMOUNT);
  const frosted = mix(wet, grassColors.uFrost, frostShare);
  const snowShare = uSnowCover.mul(mix(0.45, 0.85, along));
  return mix(frosted, grassColors.uSnow, snowShare);
});
