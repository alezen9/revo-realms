import { float, Fn, fwidth, mix, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";

const SUN_CHORD = 0.0048;
const MOON_CHORD = 0.0058;

export const solarHalo = Fn<
  [direction: Node<"vec3">, sun: Node<"vec3">, tint: Node<"vec3">],
  Node<"vec3">
>(([direction, sun, tint]) => {
  const delta = direction.sub(sun);
  const separation = delta.dot(delta);
  const core = float(0.34).div(separation.mul(260).add(1).pow(1.7));
  const glow = float(0.065).div(separation.mul(22).add(1).pow(1.6));
  return tint.mul(core.add(glow));
});

const disk = Fn<
  [separation: Node<"float">, edge: Node<"float">],
  Node<"float">
>(([separation, edge]) => {
  const width = fwidth(separation).max(2e-6);
  return float(1).sub(
    smoothstep(edge.sub(width).max(0), edge.add(width), separation),
  );
});

export const solarDisk = Fn<
  [direction: Node<"vec3">, sun: Node<"vec3">, tint: Node<"vec3">],
  Node<"vec3">
>(([direction, sun, tint]) => {
  const delta = direction.sub(sun);
  const separation = delta.dot(delta);
  const limb = float(1)
    .sub(separation.div(SUN_CHORD ** 2).clamp(0, 1))
    .sqrt();
  return tint.mul(disk(separation, SUN_CHORD ** 2)).mul(limb.mul(14).add(12));
});

export const lunarLight = Fn<
  [direction: Node<"vec3">, moon: Node<"vec3">, sun: Node<"vec3">],
  Node<"vec3">
>(([direction, moon, sun]) => {
  const delta = direction.sub(moon);
  const separation = delta.dot(delta);
  const night = float(1).sub(smoothstep(-0.2, -0.02, sun.y));
  const aboveHorizon = smoothstep(-0.02, 0.045, moon.y);
  const limb = float(1)
    .sub(separation.div(MOON_CHORD ** 2).clamp(0, 1))
    .sqrt();
  const face = disk(separation, MOON_CHORD ** 2).mul(limb.mul(0.39).add(0.57));
  const glow = float(0.028).div(separation.mul(1300).add(1).pow(1.55));
  return vec3(0.71, 0.8, 1).mul(night.mul(aboveHorizon)).mul(face.add(glow));
});

export const nightSky = Fn<
  [direction: Node<"vec3">, sun: Node<"vec3">],
  Node<"vec3">
>(([direction, sun]) => {
  const night = float(1).sub(smoothstep(-0.24, -0.03, sun.y));
  return mix(
    vec3(0.0065, 0.012, 0.021),
    vec3(0.0025, 0.005, 0.012),
    direction.y.clamp(0, 1),
  ).mul(night);
});

export const lowerHemisphere = Fn<
  [sun: Node<"vec3">, solarTint: Node<"vec3">],
  Node<"vec3">
>(([sun, solarTint]) => {
  const daylight = smoothstep(-0.11, 0.28, sun.y);
  return mix(vec3(0.002, 0.004, 0.008), vec3(0.11, 0.13, 0.14), daylight).add(
    solarTint.mul(0.035),
  );
});
