import { Vector2 } from "three";
import {
  exp,
  float,
  Fn,
  mix,
  rotate,
  smoothstep,
  texture,
  texture3D,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../assets/Assets";
import { HOURS_PER_DAY, timeOfDay } from "../../environment/TimeOfDay";
import { weatherState } from "../../environment/weatherState";
import { OBSERVER_ALTITUDE } from "./luts/atmosphereMedium";
import { sampleTransmittance } from "./luts/TransmittanceLut";
import { uLightDirection, uLightIntensity, uLightTint } from "./sunAndMoon";

const CLOUD_HEIGHT = 170;
const CLOUD_DEPTH = 60;
const CLOUD_ALTITUDE_IN_KILOMETERS = OBSERVER_ALTITUDE + CLOUD_HEIGHT / 1000;
const CURVE_RADIUS = 10000;
const FARTHEST_CLOUD = Math.sqrt(2 * CURVE_RADIUS * CLOUD_HEIGHT);
const REGION_METERS = 3600;
const BILLOW_METERS = 520;
const PUFF_METERS = 260;
const PUFF_SECONDS = 1500;
const REGION_ANGLE = (31 * Math.PI) / 180;
const REGION_LEVEL = Math.log2(BILLOW_METERS / REGION_METERS);
const REGION_DRIFT_SHARE = 0.5;
const REGION_STRENGTH = 0.9;
const BILLOW_STRENGTH = 0.7;
const PUFF_STRENGTH = 0.9;
const FINE_PUFF_STRENGTH = 0.63;
const COVER_EDGE = 2.3;
const OPACITY = 2.2;
const SELF_SHADE = 0.5;
const SUNWARD_SHADE = 2;
const BRIGHTNESS = 0.36;
// meters, clouds farther away read smaller mip levels of the noise
const SHARPEST_DISTANCE = 850;
// an hour on the clock moves the clouds as much as this many real seconds
const SECONDS_PER_HOUR = 240;
const NOISE_MEAN = 0.49;
const NOISE_SPREAD = 0.09;
const PUFF_MEAN = vec2(0.566, 0.488);
const PUFF_SPREAD = vec2(0.123, 0.129);

export class CloudLayer {
  readonly settings = { driftSpeed: 1, changeSpeed: 1 };
  private readonly uCover = uniform(0);
  private readonly uDrift = uniform(new Vector2());
  private readonly uAge = uniform(0);
  private hour = timeOfDay.hour;

  update(delta: number) {
    const { cloudCover, cloudSpeed, cloudDirectionXZ } = weatherState;
    const { driftSpeed, changeSpeed } = this.settings;
    const { hour } = timeOfDay;
    const hoursPassed = getHoursBetween(this.hour, hour);
    const seconds = delta + hoursPassed * SECONDS_PER_HOUR;
    const distance = cloudSpeed * driftSpeed * seconds;
    this.hour = hour;
    this.uCover.value = cloudCover;
    this.uDrift.value.addScaledVector(cloudDirectionXZ, distance);
    this.uAge.value += (changeSpeed * seconds) / PUFF_SECONDS;
  }

  private getRegion = Fn<
    [point: Node<"vec2">, level: Node<"float">],
    Node<"float">
  >(([point, level]) => {
    const drifted = point.sub(this.uDrift.mul(REGION_DRIFT_SHARE));
    const turned = rotate(drifted, float(REGION_ANGLE));
    return sampleNoise(turned.div(REGION_METERS), level.add(REGION_LEVEL));
  });

  private getShape = Fn<
    [point: Node<"vec2">, level: Node<"float">],
    Node<"float">
  >(([point, level]) => {
    const drifted = point.sub(this.uDrift).toVar();
    const billow = sampleNoise(drifted.div(BILLOW_METERS), level);
    const puffs = samplePuffs(drifted.div(PUFF_METERS), this.uAge).toVar();
    return billow
      .mul(BILLOW_STRENGTH)
      .add(puffs.x.mul(PUFF_STRENGTH))
      .add(puffs.y.mul(FINE_PUFF_STRENGTH));
  });

  private getThickness = Fn<
    [shape: Node<"float">, region: Node<"float">],
    Node<"float">
  >(([shape, region]) => {
    const overcast = smoothstep(0.75, 1, this.uCover);
    const edge = mix(COVER_EDGE, -COVER_EDGE, this.uCover)
      .sub(overcast.mul(1.7))
      .sub(region.mul(REGION_STRENGTH));
    const softness = float(1.5).sub(region.mul(0.4)).clamp(0.9, 2.2);
    const thickness = shape.sub(edge).max(0).div(softness).toVar();
    const fadeIn = smoothstep(0, 0.1, this.uCover);
    return thickness.mul(thickness).div(thickness.add(1)).mul(fadeIn);
  });

  // rgb -> light the clouds add
  // a -> share of the light behind the clouds that gets through
  readonly sample = Fn<
    [origin: Node<"vec3">, ray: Node<"vec3">, air: Node<"vec3">],
    Node<"vec4">
  >(([origin, ray, air]) => {
    const distance = getLayerDistance(origin, ray).toVar();
    const point = origin.xz.add(ray.xz.mul(distance)).toVar();
    const footprint = distance.div(ray.y.max(0.01).mul(SHARPEST_DISTANCE));
    const level = footprint.max(1).log2().toVar();
    const region = this.getRegion(point, level).toVar();
    const shape = this.getShape(point, level);
    const thickness = this.getThickness(shape, region).toVar();
    const transparency = exp(thickness.mul(-OPACITY)).toVar();

    const towardLight = uLightDirection.xz
      .mul(CLOUD_DEPTH)
      .div(uLightDirection.y.max(0.35));
    const sunwardShape = this.getShape(point.add(towardLight), level);
    const sunwardThickness = this.getThickness(sunwardShape, region);
    const shade = thickness
      .mul(SELF_SHADE)
      .add(sunwardThickness.mul(SUNWARD_SHADE));
    const lightThrough = float(1).div(shade.add(1));
    const aroundSun = ray.dot(uLightDirection).max(0).pow(10);
    const brightEdge = aroundSun.mul(transparency).mul(BRIGHTNESS);
    const sunRadiance = sampleTransmittance(
      float(CLOUD_ALTITUDE_IN_KILOMETERS),
      uLightDirection.y,
    )
      .mul(uLightTint)
      .mul(uLightIntensity);
    const sunlit = sunRadiance
      .mul(lightThrough)
      .mul(brightEdge.add(BRIGHTNESS));
    const skylit = air.mul(transparency.mul(0.32).add(0.4));

    const horizonFade = smoothstep(0.015, 0.085, ray.y);
    const opacity = float(1).sub(transparency).mul(horizonFade).toVar();
    const light = sunlit.add(skylit).mul(opacity);
    return vec4(light, float(1).sub(opacity));
  });

  readonly traceSunlight = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const distance = getLayerDistance(position, uLightDirection).toVar();
      const point = position.xz.add(uLightDirection.xz.mul(distance)).toVar();
      const level = mix(1.5, 3.3, smoothstep(700, FARTHEST_CLOUD, distance));
      const region = this.getRegion(point, level);
      const thickness = this.getThickness(this.getShape(point, level), region);
      return exp(thickness.mul(-OPACITY));
    },
  );
}

export const cloudLayer = new CloudLayer();

// the short way around midnight
const getHoursBetween = (start: number, end: number) => {
  const hours = end - start;
  return hours - Math.round(hours / HOURS_PER_DAY) * HOURS_PER_DAY;
};

const getLayerDistance = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"float">
>(([origin, ray]) => {
  const height = float(CLOUD_HEIGHT).sub(origin.y).max(0);
  const slope = ray.y.mul(CURVE_RADIUS).toVar();
  const reach = slope.mul(slope).add(height.mul(2 * CURVE_RADIUS));
  return reach.sqrt().sub(slope);
});

// both noises: 0 is the average, 1 is one standard deviation above it
const sampleNoise = Fn<[uv: Node<"vec2">, level: Node<"float">], Node<"float">>(
  ([uv, level]) =>
    texture(assets.resources.noise)
      .sample(uv)
      .level(level.max(0))
      .g.sub(NOISE_MEAN)
      .div(NOISE_SPREAD),
);

// x -> puffs
// y -> finer puffs
const samplePuffs = Fn<[uv: Node<"vec2">, age: Node<"float">], Node<"vec2">>(
  ([uv, age]) =>
    texture3D(assets.resources.volumeNoise)
      .sample(vec3(uv.x, age, uv.y))
      .level(float(0))
      .rg.sub(PUFF_MEAN)
      .div(PUFF_SPREAD),
);
