import { float, Fn, fwidth, mix, smoothstep, vec3 } from "three/tsl";
import type { Node } from "three/webgpu";
import { SUN_ENERGY } from "./luts/atmosphereMedium";

const DISK_RADIUS = 0.00465;
export const MOON_ENERGY = 0.065;
export const MOON_FADE_START = -0.035;
export const MOON_FADE_END = -0.15;

export const moonVisibility = Fn<[solarHeight: Node<"float">], Node<"float">>(
  ([solarHeight]) =>
    float(1).sub(smoothstep(MOON_FADE_END, MOON_FADE_START, solarHeight)),
);

const disk = Fn<[direction: Node<"vec3">, center: Node<"vec3">], Node<"float">>(
  ([direction, center]) => {
    const separation = direction.sub(center).length();
    const width = fwidth(separation).mul(0.5).clamp(0.00005, DISK_RADIUS);
    const coverage = float(1).sub(
      smoothstep(
        float(DISK_RADIUS).sub(width),
        float(DISK_RADIUS).add(width),
        separation,
      ),
    );
    const limb = float(1).sub(separation.div(DISK_RADIUS).pow(2).min(1)).sqrt();
    return coverage.mul(limb.mul(0.45).add(0.55));
  },
);

export const solarDisk = Fn<
  [direction: Node<"vec3">, sun: Node<"vec3">, tint: Node<"vec3">],
  Node<"vec3">
>(([direction, sun, tint]) =>
  tint.mul(disk(direction, sun)).mul(SUN_ENERGY * 4),
);

export const lunarDisk = Fn<
  [
    direction: Node<"vec3">,
    moon: Node<"vec3">,
    sun: Node<"vec3">,
    tint: Node<"vec3">,
  ],
  Node<"vec3">
>(([direction, moon, sun, tint]) =>
  tint.mul(disk(direction, moon)).mul(moonVisibility(sun.y)),
);

export const airglow = Fn<[direction: Node<"vec3">], Node<"vec3">>(
  ([direction]) =>
    mix(
      vec3(0.009, 0.013, 0.02),
      vec3(0.004, 0.006, 0.01),
      direction.y.clamp(0, 1),
    ),
);
