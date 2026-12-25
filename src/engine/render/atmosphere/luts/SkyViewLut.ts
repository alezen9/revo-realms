import {
  exp,
  float,
  Fn,
  instanceIndex,
  Loop,
  mix,
  texture,
  textureStore,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { SUN_ENERGY, uSunDirection } from "../sunAndMoon";
import {
  getAltitudeAlongRay,
  getExtinction,
  getHorizon,
  getMiePhase,
  getRayleighPhase,
  getRayLength,
  getScattering,
  GROUND_RADIUS_IN_KILOMETERS,
  OBSERVER_ALTITUDE_IN_KILOMETERS,
  uMieAnisotropy,
} from "./atmosphereMedium";
import { createLut } from "./createLut";
import { sampleMultipleScattering } from "./MultipleScatteringLut";
import { sampleTransmittance } from "./TransmittanceLut";

const WIDTH = 200;
const HEIGHT = 100;
const STEPS = 16;
const SUN_GLOW = 0.2;

const lut = createLut("Atmosphere sky view", WIDTH, HEIGHT);

const fillTexel = Fn(() => {
  const texel = uvec2(instanceIndex.mod(WIDTH), instanceIndex.div(WIDTH));
  const uv = vec2(texel).add(0.5).div(vec2(WIDTH, HEIGHT));
  const altitude = float(OBSERVER_ALTITUDE_IN_KILOMETERS);
  const rayY = mix(getHorizon(altitude), 1, uv.y.mul(uv.y)).toVar();
  const rayRadius = float(1).sub(rayY.mul(rayY)).sqrt();
  const rayX = rayRadius.mul(uv.x.mul(Math.PI).cos());
  const sunX = uSunDirection.xz.length();
  const sunY = uSunDirection.y;
  const towardSun = rayX.mul(sunX).add(rayY.mul(sunY)).toVar();
  const airPhase = getRayleighPhase(towardSun).toVar();
  const miePhase = getMiePhase(towardSun, uMieAnisotropy);
  const hazePhase = miePhase.mul(SUN_GLOW).toVar();
  const rayLength = getRayLength(altitude, rayY).toVar();
  const throughput = vec3(1).toVar();
  const light = vec3(0).toVar();

  Loop(STEPS, ({ i }) => {
    const share = float(i).add(0.5).div(STEPS);
    const distance = share.mul(share).mul(rayLength).toVar();
    const stepLength = share.mul(rayLength).mul(2 / STEPS);
    const stepAltitude = getAltitudeAlongRay(altitude, rayY, distance).toVar();
    const groundTurn = towardSun.mul(distance).div(GROUND_RADIUS_IN_KILOMETERS);
    const stepSunY = sunY.add(groundTurn).toVar();
    const extinction = getExtinction(stepAltitude).toVar();
    const transmittance = exp(extinction.mul(stepLength).negate()).toVar();
    const visibleLength = throughput
      .mul(float(1).sub(transmittance))
      .div(extinction);
    const scattering = getScattering(stepAltitude).toVar();
    const airScattering = scattering.rgb.mul(airPhase);
    const hazeScattering = scattering.a.mul(hazePhase);
    const sunScattering = airScattering.add(hazeScattering);
    const evenScattering = scattering.rgb.add(scattering.a);
    const sunlight = sampleTransmittance(stepAltitude, stepSunY);
    const airlight = sampleMultipleScattering(stepAltitude, stepSunY);
    const scatteredSunlight = sunlight.mul(sunScattering);
    const scatteredAirlight = airlight.mul(evenScattering);
    const scattered = scatteredSunlight.add(scatteredAirlight);
    const stepLight = scattered.mul(visibleLength);
    light.addAssign(stepLight);
    throughput.mulAssign(transmittance);
  });

  textureStore(lut, texel, vec4(light.mul(SUN_ENERGY), 1));
});

export const fillSkyView = fillTexel()
  .compute(WIDTH * HEIGHT)
  .setName("Atmosphere sky view");

export const sampleSkyView = Fn<[ray: Node<"vec3">], Node<"vec3">>(([ray]) => {
  const rayXZ = ray.xz.div(ray.xz.length().max(0.0001));
  const sunXZ = uSunDirection.xz.normalize();
  const angleFromSun = rayXZ.dot(sunXZ).clamp(-1, 1).acos();
  const horizon = getHorizon(float(OBSERVER_ALTITUDE_IN_KILOMETERS)).toVar();
  const heightShare = ray.y.sub(horizon).div(float(1).sub(horizon));
  const uv = vec2(angleFromSun.div(Math.PI), heightShare.max(0).sqrt());
  return texture(lut).sample(uv).level(float(0)).rgb;
});
