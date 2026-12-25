import { MathUtils, Vector2 } from "three";
import {
  exp,
  float,
  Fn,
  mix,
  smoothstep,
  texture,
  texture3D,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../assets/Assets";
import { HOURS_PER_DAY } from "../../environment/solarOrbit";
import { timeOfDay } from "../../environment/TimeOfDay";
import { weatherState } from "../../environment/weatherState";
import { uGameDeltaTimeInSeconds } from "../../time/gameTime";
import { getLightColor, uLightDirection, uLightIntensity } from "./sunAndMoon";

const CLOUD_HEIGHT_IN_METERS = 170;
const CLOUD_DEPTH_IN_METERS = 60;
const CURVE_RADIUS_IN_METERS = 10000;
const REGION_METERS = 3600;
const BILLOW_METERS = 520;
const PUFF_METERS = 260;
const PUFF_SECONDS = 1500;
const REGION_DRIFT_SHARE = 0.5;
const REGION_STRENGTH = 1.33;
const FINE_PUFF_STRENGTH = 0.65;
const CLEAR_EDGE = 2.21;
const OVERCAST_EDGE = 0.9;
const EDGE_SOFTNESS = 0.2;
const FADE_IN_COVER = 0.1;
const DENSITY = 11;
const LOWEST_LIGHT = 0.35;
const SELF_SHADE = 0.23;
const SUNWARD_SHADE = 0.91;
const SUN_BRIGHTNESS = 0.36;
const SUN_GLOW_FOCUS = 10;
const THICK_SKY_BRIGHTNESS = 0.4;
const THIN_SKY_BRIGHTNESS = 0.72;
const HORIZON_FADE_START = 0.015;
const HORIZON_FADE_END = 0.085;
const SHARPEST_DISTANCE_IN_METERS = 850;
const SHADOW_LEVEL = 1.5;
const CLOUD_SECONDS_PER_CLOCK_HOUR = 240;

export class CloudLayer {
  readonly settings = { driftSpeed: 1, changeSpeed: 1 };
  private readonly uEdge = uniform(0);
  private readonly uDensity = uniform(0);
  private readonly uDrift = uniform(new Vector2());
  private readonly uAge = uniform(0);
  private previousHour = timeOfDay.hour;

  update() {
    const delta = uGameDeltaTimeInSeconds.value;
    const { cloudCover, cloudVelocityXZ } = weatherState;
    const { driftSpeed, changeSpeed } = this.settings;
    const { hour } = timeOfDay;
    const hoursMoved = hour - this.previousHour;
    const midnightsCrossed = Math.round(hoursMoved / HOURS_PER_DAY);
    const hoursPassed = hoursMoved - midnightsCrossed * HOURS_PER_DAY;
    const seconds = delta + hoursPassed * CLOUD_SECONDS_PER_CLOCK_HOUR;
    const overcast = cloudCover ** 2.5;
    const fadeIn = MathUtils.smoothstep(cloudCover, 0, FADE_IN_COVER);

    this.previousHour = hour;
    this.uEdge.value = MathUtils.lerp(CLEAR_EDGE, OVERCAST_EDGE, overcast);
    this.uDensity.value = DENSITY * fadeIn;
    this.uDrift.value.addScaledVector(cloudVelocityXZ, driftSpeed * seconds);
    this.uAge.value += (changeSpeed * seconds) / PUFF_SECONDS;
  }

  private getThickness = Fn<
    [point: Node<"vec2">, level: Node<"float">],
    Node<"float">
  >(([point, level]) => {
    const { uEdge, uDensity, uDrift, uAge } = this;
    const noise = texture(assets.resources.noise);
    const volumeNoise = texture3D(assets.resources.volumeNoise);
    const cloudPoint = point.sub(uDrift).toVar();
    const regionPoint = point.sub(uDrift.mul(REGION_DRIFT_SHARE));
    const puffPoint = cloudPoint.div(PUFF_METERS).toVar();
    const puffUv = vec3(puffPoint.x, uAge, puffPoint.y);
    const region = noise.sample(regionPoint.div(REGION_METERS)).level(level).g;
    const billow = noise.sample(cloudPoint.div(BILLOW_METERS)).level(level).g;
    const puffs = volumeNoise.sample(puffUv).level(float(0)).rg.toVar();

    const regions = region.mul(REGION_STRENGTH);
    const finePuffs = puffs.y.mul(FINE_PUFF_STRENGTH);
    const shape = regions.add(billow).add(puffs.x).add(finePuffs);
    const inside = shape.sub(uEdge).max(0).toVar();
    const softInside = inside.mul(inside).div(inside.add(EDGE_SOFTNESS));
    return softInside.mul(uDensity);
  });

  // rgb -> light the clouds add
  // a -> share of the light behind the clouds that gets through
  readonly sample = Fn<
    [origin: Node<"vec3">, ray: Node<"vec3">, air: Node<"vec3">],
    Node<"vec4">
  >(([origin, ray, air]) => {
    const distance = getLayerDistance(origin, ray).toVar();
    const point = origin.xz.add(ray.xz.mul(distance)).toVar();
    const stretch = distance
      .div(SHARPEST_DISTANCE_IN_METERS)
      .div(ray.y.max(0.01));
    const level = stretch.max(1).log2().toVar();
    const thickness = this.getThickness(point, level).toVar();
    const transparency = exp(thickness.negate()).toVar();

    const lightHeight = uLightDirection.y.max(LOWEST_LIGHT);
    const towardLight = uLightDirection.xz
      .mul(CLOUD_DEPTH_IN_METERS)
      .div(lightHeight);
    const sunward = this.getThickness(point.add(towardLight), level);
    const selfShade = thickness.mul(SELF_SHADE);
    const shade = selfShade.add(sunward.mul(SUNWARD_SHADE));
    const aroundSun = ray.dot(uLightDirection).max(0).pow(SUN_GLOW_FOCUS);
    const brightEdge = aroundSun.mul(transparency);
    const sunlight = getLightColor().mul(uLightIntensity).mul(SUN_BRIGHTNESS);
    const sunlit = sunlight.mul(brightEdge.add(1)).div(shade.add(1));
    const skyBrightness = mix(
      THICK_SKY_BRIGHTNESS,
      THIN_SKY_BRIGHTNESS,
      transparency,
    );
    const skylit = air.mul(skyBrightness);

    const horizonFade = smoothstep(HORIZON_FADE_START, HORIZON_FADE_END, ray.y);
    const opacity = float(1).sub(transparency).mul(horizonFade).toVar();
    const light = sunlit.add(skylit).mul(opacity);
    return vec4(light, float(1).sub(opacity));
  });

  readonly sunlightThroughClouds = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const distance = getLayerDistance(position, uLightDirection);
      const point = position.xz.add(uLightDirection.xz.mul(distance));
      const thickness = this.getThickness(point, float(SHADOW_LEVEL));
      return exp(thickness.negate());
    },
  );
}

export const cloudLayer = new CloudLayer();

const getLayerDistance = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"float">
>(([origin, ray]) => {
  const height = float(CLOUD_HEIGHT_IN_METERS).sub(origin.y).max(0);
  const slope = ray.y.mul(CURVE_RADIUS_IN_METERS).toVar();
  const reach = slope.mul(slope).add(height.mul(2 * CURVE_RADIUS_IN_METERS));
  return reach.sqrt().sub(slope);
});
