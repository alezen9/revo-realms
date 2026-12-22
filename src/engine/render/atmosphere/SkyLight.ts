import {
  float,
  Fn,
  instancedArray,
  Loop,
  max,
  uniform,
  uvec3,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { renderDevice } from "../RenderDevice";
import { stage } from "../Stage";
import type { Atmosphere } from "./Atmosphere";

const FULL_TURN = 2 * Math.PI;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const SKY_RAYS = 64;
const RAY_SOLID_ANGLE = FULL_TURN / SKY_RAYS;
const HORIZON_RAYS = 8;
const HORIZON_HEIGHT = 0.05;
const CLOUD_RAYS = 4;
const CLOUD_RAY_SPREAD = 150;
const GROUND_ALBEDO = vec3(0.22, 0.2, 0.15);
const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const LIGHTNING_LIGHT = vec3(1.2, 1.29, 1.5);
const DAY_BRIGHTNESS = 0.52;
const DAY_CONTRAST = 0.545;

export class SkyLight {
  readonly uSkyBrightness = uniform(1.35);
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
  readonly exposure = this.light.element(7).a;
  readonly horizonColor = this.light.element(8).rgb;
  readonly sunThroughClouds = this.light.element(8).a;
  private readonly updateNode;

  constructor(private readonly atmosphere: Atmosphere) {
    this.updateNode = this.gatherLight().compute(1).setName("Sky light");
  }

  // no sun disk and no flash, the sun is added apart and eyes have no time to adapt to a flash
  private getSky = Fn<[ray: Node<"vec3">], Node<"vec3">>(([ray]) =>
    this.atmosphere.composeSky(
      stage.uMainCameraPosition,
      ray,
      vec3(0),
      float(0),
    ),
  );

  private getHorizonColor = Fn(() => {
    const color = vec3(0).toVar();
    Loop(HORIZON_RAYS, ({ i }) => {
      const angle = float(i).mul(FULL_TURN / HORIZON_RAYS);
      color.addAssign(this.getSky(getRay(float(HORIZON_HEIGHT), angle)));
    });
    return color.div(HORIZON_RAYS);
  });

  private getSunThroughClouds = Fn(() => {
    const { atmosphere } = this;
    const origin = stage.uMainCameraPosition;
    const share = atmosphere.sunlightThroughClouds(origin).toVar();
    Loop(CLOUD_RAYS, ({ i }) => {
      const angle = float(i).mul(FULL_TURN / CLOUD_RAYS);
      const offset = vec3(angle.cos(), 0, angle.sin()).mul(CLOUD_RAY_SPREAD);
      share.addAssign(atmosphere.sunlightThroughClouds(origin.add(offset)));
    });
    return share.div(CLOUD_RAYS + 1);
  });

  private getExposure = Fn<[light: Node<"vec3">], Node<"float">>(([light]) => {
    const luminance = light.dot(LUMINANCE_WEIGHTS).toVar();
    const dayBrightness = luminance.pow(DAY_CONTRAST).mul(DAY_BRIGHTNESS);
    const brightness = max(dayBrightness, this.uNightBrightness);
    const compensation = this.uExposureCompensation.exp2();
    return brightness.div(luminance).mul(compensation);
  });

  private gatherLight = Fn(() => {
    const { light, atmosphere } = this;
    const right = vec3(0).toVar();
    const left = vec3(0).toVar();
    const up = vec3(0).toVar();
    const front = vec3(0).toVar();
    const back = vec3(0).toVar();

    Loop(SKY_RAYS, ({ i }) => {
      const height = float(i).add(0.5).div(SKY_RAYS);
      const ray = getRay(height, float(i).mul(GOLDEN_ANGLE)).toVar();
      const sky = this.getSky(ray).toVar();
      right.addAssign(sky.mul(ray.x.max(0)));
      left.addAssign(sky.mul(ray.x.negate().max(0)));
      up.addAssign(sky.mul(ray.y));
      front.addAssign(sky.mul(ray.z.max(0)));
      back.addAssign(sky.mul(ray.z.negate().max(0)));
    });

    const sunColor = atmosphere.getSunColor().toVar();
    const sunThroughClouds = this.getSunThroughClouds().toVar();
    const sunOnGround = sunColor
      .mul(atmosphere.sunIntensity)
      .mul(atmosphere.uSunDirection.y)
      .mul(sunThroughClouds);

    const skyShare = this.uSkyBrightness.mul(RAY_SOLID_ANGLE).toVar();
    const skyOnGround = up.mul(skyShare).toVar();
    const lightOnGround = sunOnGround.add(skyOnGround).toVar();
    const ground = lightOnGround.mul(GROUND_ALBEDO).toVar();
    const beside = ground.mul(0.5).toVar();
    const exposure = this.getExposure(lightOnGround);

    const flash = LIGHTNING_LIGHT.mul(atmosphere.uLightningFlash).toVar();
    const sides = right.add(left).add(front).add(back).mul(skyShare);
    const average = sides.add(beside.mul(4)).add(skyOnGround).add(ground);
    light.element(0).rgb.assign(right.mul(skyShare).add(beside).add(flash));
    light.element(1).rgb.assign(left.mul(skyShare).add(beside).add(flash));
    light.element(2).rgb.assign(skyOnGround.add(flash));
    light.element(3).rgb.assign(ground.add(flash));
    light.element(4).rgb.assign(front.mul(skyShare).add(beside).add(flash));
    light.element(5).rgb.assign(back.mul(skyShare).add(beside).add(flash));
    light.element(6).rgb.assign(average.div(6).add(flash));
    light.element(7).assign(vec4(sunColor, exposure));
    light.element(8).assign(vec4(this.getHorizonColor(), sunThroughClouds));
  });

  sample = Fn<[normal: Node<"vec3">], Node<"vec3">>(([normal]) => {
    const share = normal.mul(normal).toVar();
    const isNegative = uvec3(normal.lessThan(0)).toVar();
    const alongX = this.light.element(isNegative.x).rgb;
    const alongY = this.light.element(isNegative.y.add(2)).rgb;
    const alongZ = this.light.element(isNegative.z.add(4)).rgb;
    return alongX
      .mul(share.x)
      .add(alongY.mul(share.y))
      .add(alongZ.mul(share.z));
  });

  render() {
    renderDevice.renderer.compute(this.updateNode);
  }

  warmup() {
    this.render();
  }
}

const getRay = Fn<[height: Node<"float">, angle: Node<"float">], Node<"vec3">>(
  ([height, angle]) => {
    const radius = float(1).sub(height.mul(height)).sqrt();
    const flat = vec2(angle.cos(), angle.sin()).mul(radius);
    return vec3(flat.x, height, flat.y);
  },
);
