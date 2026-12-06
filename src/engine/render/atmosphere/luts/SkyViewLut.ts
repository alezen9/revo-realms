import {
  float,
  Fn,
  Loop,
  mix,
  screenUV,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, WebGPURenderer } from "three/webgpu";
import { AtmosphereLutTarget } from "./AtmosphereLutTarget";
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
import type { MultipleScatteringLut } from "./MultipleScatteringLut";
import type { TransmittanceLut } from "./TransmittanceLut";

const WIDTH = 200;
const HEIGHT = 100;
const INTEGRATION_STEPS = 16;
const ELEVATION_STEP = Math.PI / 180;

class SkyViewTile {
  private readonly target: AtmosphereLutTarget;

  dispose() {
    this.target.dispose();
  }
  private readonly solarElevation = uniform(0);
  index = Number.NaN;

  constructor(
    private readonly transmittance: TransmittanceLut,
    private readonly multipleScattering: MultipleScatteringLut,
  ) {
    this.target = new AtmosphereLutTarget(
      "Atmosphere sky view",
      WIDTH,
      HEIGHT,
      this.computeTexel(),
    );
  }

  render(renderer: WebGPURenderer, index: number) {
    if (this.index === index) return;
    this.solarElevation.value = Math.max(
      -Math.PI / 2,
      Math.min(Math.PI / 2, index * ELEVATION_STEP),
    );
    this.target.render(renderer);
    this.index = index;
  }

  sample = Fn<[uv: Node<"vec2">], Node<"vec3">>(([uv]) => {
    return this.target.texture.sample(uv).level(float(0)).rgb;
  });

  private computeTexel = Fn(() => {
    const uv = screenUV
      .mul(vec2(WIDTH, HEIGHT))
      .sub(0.5)
      .div(vec2(WIDTH - 1, HEIGHT - 1));
    const observerHeight = float(OBSERVER_ALTITUDE);
    const horizon = groundHorizon(observerHeight);
    const viewY = mix(horizon, float(1), uv.y.mul(uv.y));
    const skyAzimuth = uv.x.mul(Math.PI);
    const sunY = this.solarElevation.sin();
    const viewX = float(1)
      .sub(viewY.mul(viewY))
      .max(0)
      .sqrt()
      .mul(skyAzimuth.cos());
    const viewSunDot = viewX
      .mul(this.solarElevation.cos())
      .add(viewY.mul(sunY))
      .clamp(-1, 1);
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
      const transmittance = extinction
        .mul(end.sub(start))
        .negate()
        .exp()
        .toVar();
      const daylight = this.transmittance
        .sample(height, localSunY)
        .mul(scattering.rgb.mul(phaseR).add(scattering.a.mul(phaseM)));
      const indirect = this.multipleScattering
        .sample(height, localSunY)
        .mul(scattering.rgb.add(scattering.a));
      radiance.addAssign(
        throughput
          .mul(segmentIntegral(extinction, transmittance))
          .mul(daylight.add(indirect)),
      );
      throughput.mulAssign(transmittance);
      start.assign(end);
    });

    return vec4(radiance.mul(SUN_ENERGY), 1);
  });
}

export class SkyViewLut {
  private readonly first: SkyViewTile;
  private readonly second: SkyViewTile;

  dispose() {
    this.first.dispose();
    this.second.dispose();
  }
  private readonly blend = uniform(0);
  private elevation = 0;

  constructor(
    transmittance: TransmittanceLut,
    multipleScattering: MultipleScatteringLut,
  ) {
    this.first = new SkyViewTile(transmittance, multipleScattering);
    this.second = new SkyViewTile(transmittance, multipleScattering);
  }

  invalidate() {
    this.first.index = Number.NaN;
    this.second.index = Number.NaN;
  }

  setSunElevation(elevation: number) {
    this.elevation = elevation;
  }

  render(renderer: WebGPURenderer) {
    const anchor = this.elevation / ELEVATION_STEP;
    const lowerIndex = Math.floor(anchor);
    const upperIndex = lowerIndex + 1;
    const isFirstLower = lowerIndex % 2 === 0;
    this.first.render(renderer, isFirstLower ? lowerIndex : upperIndex);
    this.second.render(renderer, isFirstLower ? upperIndex : lowerIndex);
    const fraction = anchor - lowerIndex;
    this.blend.value = isFirstLower ? fraction : 1 - fraction;
  }

  sample = Fn<
    [direction: Node<"vec3">, sunDirection: Node<"vec3">],
    Node<"vec3">
  >(([direction, sunDirection]) => {
    const horizontalScale = direction.xz
      .length()
      .mul(sunDirection.xz.length())
      .max(1e-4);
    const azimuthCosine = direction.xz
      .dot(sunDirection.xz)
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
    return mix(this.first.sample(uv), this.second.sample(uv), this.blend);
  });
}
