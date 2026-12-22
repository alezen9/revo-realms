import {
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
import {
  altitudeAlongPath,
  groundHorizon,
  GROUND_RADIUS,
  miePhase,
  OBSERVER_ALTITUDE,
  pathDistance,
  rayleighPhase,
  sampleExtinction,
  sampleScattering,
  segmentIntegral,
  SUN_ENERGY,
} from "./atmosphereMedium";
import { createLut } from "./createLut";
import { sampleMultipleScattering } from "./MultipleScatteringLut";
import { sampleTransmittance } from "./TransmittanceLut";

const WIDTH = 200;
const HEIGHT = 100;
const INTEGRATION_STEPS = 16;

export class SkyViewLut {
  private readonly lut = createLut("Atmosphere sky view", WIDTH, HEIGHT);
  readonly updateNode;

  constructor(private readonly sunDirection: Node<"vec3">) {
    this.updateNode = this.fillTexel()
      .compute(WIDTH * HEIGHT)
      .setName("Atmosphere sky view");
  }

  private fillTexel = Fn(() => {
    const texel = uvec2(instanceIndex.mod(WIDTH), instanceIndex.div(WIDTH));
    const uv = vec2(texel).div(vec2(WIDTH - 1, HEIGHT - 1));
    const observerHeight = float(OBSERVER_ALTITUDE);
    const horizon = groundHorizon(observerHeight);
    const viewY = mix(horizon, float(1), uv.y.mul(uv.y));
    const skyAzimuth = uv.x.mul(Math.PI);
    const sunY = this.sunDirection.y;
    const sunX = this.sunDirection.xz.length();
    const viewX = float(1)
      .sub(viewY.mul(viewY))
      .max(0)
      .sqrt()
      .mul(skyAzimuth.cos());
    const viewSunDot = viewX.mul(sunX).add(viewY.mul(sunY)).clamp(-1, 1);
    const path = pathDistance(observerHeight, viewY);
    const phaseR = rayleighPhase(viewSunDot);
    const phaseM = miePhase(viewSunDot);
    const initialSunDot = sunY.mul(GROUND_RADIUS + OBSERVER_ALTITUDE);
    const radiance = vec3(0).toVar();
    const throughput = vec3(1).toVar();
    const start = float(0).toVar();

    Loop(INTEGRATION_STEPS, ({ i }) => {
      const fraction = float(i).add(1).div(INTEGRATION_STEPS);
      const end = path.mul(fraction.mul(fraction));
      const middle = start.add(end).mul(0.5);
      const height = altitudeAlongPath(observerHeight, viewY, middle);
      const localSunY = initialSunDot
        .add(middle.mul(viewSunDot))
        .div(height.add(GROUND_RADIUS));
      const scattering = sampleScattering(height).toVar();
      const extinction = sampleExtinction(height, scattering).toVar();
      const segmentLength = end.sub(start);
      const transmittance = extinction
        .mul(segmentLength)
        .negate()
        .exp()
        .toVar();
      const daylight = sampleTransmittance(height, localSunY).mul(
        scattering.rgb.mul(phaseR).add(scattering.a.mul(phaseM)),
      );
      const indirect = sampleMultipleScattering(height, localSunY).mul(
        scattering.rgb.add(scattering.a),
      );
      radiance.addAssign(
        throughput
          .mul(segmentIntegral(extinction, transmittance, segmentLength))
          .mul(daylight.add(indirect)),
      );
      throughput.mulAssign(transmittance);
      start.assign(end);
    });

    textureStore(this.lut, texel, vec4(radiance.mul(SUN_ENERGY), 1));
  });

  sample = Fn<[direction: Node<"vec3">], Node<"vec3">>(([direction]) => {
    const horizontalScale = direction.xz
      .length()
      .mul(this.sunDirection.xz.length())
      .max(1e-4);
    const azimuthCosine = direction.xz
      .dot(this.sunDirection.xz)
      .div(horizontalScale)
      .clamp(-1, 1);
    const horizon = groundHorizon(float(OBSERVER_ALTITUDE));
    const viewShare = direction.y
      .sub(horizon)
      .div(float(1).sub(horizon))
      .clamp()
      .sqrt();
    const uv = vec2(azimuthCosine.acos().div(Math.PI), viewShare)
      .mul(vec2(WIDTH - 1, HEIGHT - 1))
      .add(0.5)
      .div(vec2(WIDTH, HEIGHT));
    return texture(this.lut).sample(uv).level(float(0)).rgb;
  });
}
