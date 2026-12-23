import {
  float,
  Fn,
  instancedArray,
  Loop,
  max,
  uniform,
  uvec3,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { stage } from "../Stage";
import { cloudLayer } from "./CloudLayer";
import { GROUND_ALBEDO } from "./luts/atmosphereMedium";
import { getSky, uLightningFlash } from "./skyColor";
import { getLightColor, uLightDirection, uLightIntensity } from "./sunAndMoon";

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const RAYS = 64;
const RAY_SOLID_ANGLE = (2 * Math.PI) / RAYS;
const HORIZON_RAYS = 8;
const HORIZON_HEIGHT = 0.05;
const CLOUD_SHADOW_RADIUS = 150;
const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const LIGHTNING_LIGHT = vec3(1.2, 1.29, 1.5);
const DAY_BRIGHTNESS = 0.52;
const DAY_CONTRAST = 0.545;

export class SkyLight {
  readonly uSkyBrightness = uniform(1);
  readonly uNightBrightness = uniform(0.15);
  readonly uExposureCompensation = uniform(0);

  // light that reaches a surface facing one side of the world
  // 0 -> right
  // 1 -> left
  // 2 -> up
  // 3 -> down
  // 4 -> front
  // 5 -> back
  // 6 -> average of all sides
  // 7 -> rgb sun color, a exposure
  // 8 -> rgb horizon color, a share of the sun that gets through the clouds
  private readonly light = instancedArray(9, "vec4");
  readonly up = this.light.element(2).rgb;
  readonly down = this.light.element(3).rgb;
  readonly average = this.light.element(6).rgb;
  readonly sunColor = this.light.element(7).rgb;
  readonly sunRadiance = this.sunColor.mul(uLightIntensity);
  readonly exposure = this.light.element(7).a;
  readonly horizonColor = this.light.element(8).rgb;
  readonly sunThroughClouds = this.light.element(8).a;
  readonly updateNode;

  constructor() {
    this.updateNode = this.gatherLight().compute(1).setName("Sky light");
  }

  private gatherLight = Fn(() => {
    const origin = stage.uMainCameraPosition;
    const right = vec3(0).toVar();
    const left = vec3(0).toVar();
    const up = vec3(0).toVar();
    const front = vec3(0).toVar();
    const back = vec3(0).toVar();
    const sunThroughClouds = float(0).toVar();

    Loop(RAYS, ({ i }) => {
      const height = float(i).add(0.5).div(RAYS);
      const ray = getRay(height, float(i).mul(GOLDEN_ANGLE)).toVar();
      const sky = getSky(origin, ray).rgb.toVar();
      const skylight = sky
        .mul(RAY_SOLID_ANGLE)
        .mul(this.uSkyBrightness)
        .toVar();
      const positive = ray.max(0).toVar();
      const negative = ray.negate().max(0).toVar();
      right.addAssign(skylight.mul(positive.x));
      left.addAssign(skylight.mul(negative.x));
      up.addAssign(skylight.mul(positive.y));
      front.addAssign(skylight.mul(positive.z));
      back.addAssign(skylight.mul(negative.z));

      const offset = ray.mul(vec3(1, 0, 1)).mul(CLOUD_SHADOW_RADIUS);
      const sunShare = cloudLayer.traceSunlight(origin.add(offset));
      sunThroughClouds.addAssign(sunShare);
    });
    sunThroughClouds.divAssign(RAYS);

    const sunColor = getLightColor().toVar();
    const sunOnGround = sunColor
      .mul(uLightIntensity)
      .mul(uLightDirection.y)
      .mul(sunThroughClouds);
    const lightOnGround = sunOnGround.add(up).toVar();
    const ground = lightOnGround.mul(GROUND_ALBEDO).toVar();
    // left out of the exposure, eyes have no time to adapt to a flash
    const flash = LIGHTNING_LIGHT.mul(uLightningFlash).toVar();
    const above = up.add(flash).toVar();
    const below = ground.add(flash).toVar();
    const beside = ground.div(2).add(flash).toVar();
    const sides = right.add(left).add(front).add(back).add(beside.mul(4));
    const average = sides.add(above).add(below).div(6);
    const exposure = this.getExposure(lightOnGround);

    const { light } = this;
    light.element(0).rgb.assign(right.add(beside));
    light.element(1).rgb.assign(left.add(beside));
    light.element(2).rgb.assign(above);
    light.element(3).rgb.assign(below);
    light.element(4).rgb.assign(front.add(beside));
    light.element(5).rgb.assign(back.add(beside));
    light.element(6).rgb.assign(average);
    light.element(7).assign(vec4(sunColor, exposure));
    light.element(8).assign(vec4(this.getHorizonColor(), sunThroughClouds));
  });

  private getHorizonColor = Fn(() => {
    const color = vec3(0).toVar();
    Loop(HORIZON_RAYS, ({ i }) => {
      const angle = float(i).mul((2 * Math.PI) / HORIZON_RAYS);
      const ray = getRay(float(HORIZON_HEIGHT), angle);
      const sky = getSky(stage.uMainCameraPosition, ray);
      color.addAssign(sky.rgb);
    });
    return color.div(HORIZON_RAYS);
  });

  private getExposure = Fn<[light: Node<"vec3">], Node<"float">>(([light]) => {
    const luminance = light.dot(LUMINANCE_WEIGHTS).toVar();
    const dayBrightness = luminance.pow(DAY_CONTRAST).mul(DAY_BRIGHTNESS);
    const brightness = max(dayBrightness, this.uNightBrightness);
    const compensation = this.uExposureCompensation.exp2();
    return brightness.div(luminance).mul(compensation);
  });

  sample = Fn<[normal: Node<"vec3">], Node<"vec3">>(([normal]) => {
    const share = normal.mul(normal).toVar();
    const isNegative = uvec3(normal.lessThan(0)).toVar();
    const alongX = this.light.element(isNegative.x).rgb.mul(share.x);
    const alongY = this.light.element(isNegative.y.add(2)).rgb.mul(share.y);
    const alongZ = this.light.element(isNegative.z.add(4)).rgb.mul(share.z);
    return alongX.add(alongY).add(alongZ);
  });
}

export const skyLight = new SkyLight();

const getRay = Fn<[height: Node<"float">, angle: Node<"float">], Node<"vec3">>(
  ([height, angle]) => {
    const radius = float(1).sub(height.mul(height)).sqrt().toVar();
    return vec3(angle.cos().mul(radius), height, angle.sin().mul(radius));
  },
);
