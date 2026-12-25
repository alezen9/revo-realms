import {
  exp,
  float,
  Fn,
  instanceIndex,
  Loop,
  step,
  texture,
  textureStore,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import {
  AIR_HEIGHT_IN_KILOMETERS,
  getAltitudeAlongRay,
  getExtinction,
  getHorizon,
  getRayLength,
  getScattering,
  GROUND_ALBEDO,
  GROUND_RADIUS_IN_KILOMETERS,
} from "./atmosphereMedium";
import { createLut } from "./createLut";
import { sampleTransmittance } from "./TransmittanceLut";

const SIZE = 32;
const RAYS = 8;
const STEPS = 12;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const EVEN_PHASE = 1 / (4 * Math.PI);

const lut = createLut("Atmosphere multiple scattering", SIZE, SIZE);

const fillTexel = Fn(() => {
  const texel = uvec2(instanceIndex.mod(SIZE), instanceIndex.div(SIZE));
  const uv = vec2(texel).add(0.5).div(SIZE);
  const altitude = uv.y.mul(uv.y).mul(AIR_HEIGHT_IN_KILOMETERS).toVar();
  const sunShare = uv.x.mul(2).sub(1);
  const sunY = sunShare.mul(sunShare.abs()).toVar();
  const sunX = float(1).sub(sunY.mul(sunY)).sqrt();
  const firstBounce = vec3(0).toVar();
  const nextBounceShare = vec3(0).toVar();

  Loop(RAYS, ({ i }) => {
    const rayShare = float(i).add(0.5).div(RAYS);
    const rayY = rayShare.mul(2).sub(1).toVar();
    const rayRadius = float(1).sub(rayY.mul(rayY)).sqrt();
    const rayX = rayRadius.mul(float(i).mul(GOLDEN_ANGLE).cos());
    const towardSun = rayX.mul(sunX).add(rayY.mul(sunY)).toVar();
    const rayLength = getRayLength(altitude, rayY).toVar();
    const throughput = vec3(1).toVar();

    Loop(STEPS, ({ i: j }) => {
      const share = float(j).add(0.5).div(STEPS);
      const distance = share.mul(share).mul(rayLength).toVar();
      const stepLength = share.mul(rayLength).mul(2 / STEPS);
      const stepAltitude = getAltitudeAlongRay(
        altitude,
        rayY,
        distance,
      ).toVar();
      const stepSunY = sunY.add(
        towardSun.mul(distance).div(GROUND_RADIUS_IN_KILOMETERS),
      );
      const extinction = getExtinction(stepAltitude).toVar();
      const transmittance = exp(extinction.mul(stepLength).negate()).toVar();
      const visibleLength = throughput
        .mul(float(1).sub(transmittance))
        .div(extinction);
      const scattering = getScattering(stepAltitude).toVar();
      const scattered = scattering.rgb.add(scattering.a).mul(visibleLength);
      const sunlight = sampleTransmittance(stepAltitude, stepSunY);
      const stepLight = scattered.mul(sunlight).mul(EVEN_PHASE);
      firstBounce.addAssign(stepLight);
      nextBounceShare.addAssign(scattered);
      throughput.mulAssign(transmittance);
    });

    const groundTurn = towardSun
      .mul(rayLength)
      .div(GROUND_RADIUS_IN_KILOMETERS);
    const groundSunY = sunY.add(groundTurn).max(0).toVar();
    const sunAtGround = sampleTransmittance(float(0), groundSunY);
    const sunOnGround = sunAtGround.mul(groundSunY);
    const hitsGround = step(rayY, getHorizon(altitude));
    const groundLight = sunOnGround
      .mul(GROUND_ALBEDO)
      .div(Math.PI)
      .mul(throughput)
      .mul(hitsGround);
    firstBounce.addAssign(groundLight);
  });

  const lostShare = float(1).sub(nextBounceShare.div(RAYS));
  const light = firstBounce.div(RAYS).div(lostShare);
  textureStore(lut, texel, vec4(light, 1));
});

export const fillMultipleScattering = fillTexel()
  .compute(SIZE * SIZE)
  .setName("Atmosphere multiple scattering");

export const sampleMultipleScattering = Fn<
  [altitude: Node<"float">, sunY: Node<"float">],
  Node<"vec3">
>(([altitude, sunY]) => {
  const sunShare = sunY.abs().sqrt().mul(sunY.sign());
  const altitudeShare = altitude.div(AIR_HEIGHT_IN_KILOMETERS).sqrt();
  const uv = vec2(sunShare.add(1).div(2), altitudeShare);
  return texture(lut).sample(uv).level(float(0)).rgb;
});
