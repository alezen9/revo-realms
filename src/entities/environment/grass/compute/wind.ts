import { Fn, mix, sin, vec2 } from "three/tsl";
import type { Node } from "three/webgpu";
import { uniforms } from "../grassConfig";

const SWELL_WAVE_VECTOR = vec2(0.08, -0.42);
const RIPPLE_WAVE_VECTOR = vec2(0.26, -0.24);
const RIPPLE_PHASE_RATE = 0.71;
const SWELL_PHASE_MODULATION = 0.45;
const AMBIENT_PUSH_AMPLITUDE = vec2(0.264, -0.6);
const GUST_AMBIENT_MIN = 0.45;
const GUST_AMBIENT_MAX = 0.9;

export const computeAmbientPush = Fn<
  [clumpXZ: Node<"vec2">, gust: Node<"float">],
  Node<"vec2">
>(([clumpXZ, gust]) => {
  const phase = uniforms.uAmbientPhase;
  const swellPhase = clumpXZ.dot(SWELL_WAVE_VECTOR).sub(phase);
  const ripplePhase = clumpXZ
    .dot(RIPPLE_WAVE_VECTOR)
    .sub(phase.mul(RIPPLE_PHASE_RATE));
  const ripple = sin(ripplePhase);
  const swell = sin(swellPhase.add(ripple.mul(SWELL_PHASE_MODULATION)));
  const gustStrength = mix(GUST_AMBIENT_MIN, GUST_AMBIENT_MAX, gust);
  return vec2(ripple, swell)
    .mul(AMBIENT_PUSH_AMPLITUDE)
    .mul(uniforms.uAmbientAmount)
    .mul(gustStrength);
});

export const computeWindPush = Fn<
  [
    ambientPush: Node<"vec2">,
    gust: Node<"float">,
    windResponse: Node<"float">,
    bladeSeed: Node<"float">,
  ],
  Node<"vec2">
>(([ambientPush, gust, windResponse, bladeSeed]) => {
  const bladeStrength = mix(0.7, 1.3, bladeSeed);
  const directionalAmount = uniforms.uDirectionalStrength
    .mul(gust)
    .mul(bladeStrength);
  const directionalWind = uniforms.uDirectionalWind;
  const crossWind = vec2(directionalWind.y.negate(), directionalWind.x);
  const gustWind = directionalWind.add(crossWind.mul(gust.sub(0.5).mul(0.3)));
  const directionalPush = gustWind.mul(directionalAmount);

  return ambientPush.add(directionalPush).mul(windResponse);
});
