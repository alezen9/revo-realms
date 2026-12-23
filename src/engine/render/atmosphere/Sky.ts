import { BackSide, MathUtils, Mesh, SphereGeometry } from "three";
import {
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  dFdx,
  dFdy,
  equirectUV,
  float,
  Fn,
  fwidth,
  mix,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { assets } from "../../assets/Assets";
import { CELESTIAL_POLE } from "../../environment/solarOrbit";
import { OBSERVER_ALTITUDE } from "./luts/atmosphereMedium";
import { sampleTransmittance } from "./luts/TransmittanceLut";
import { getSky } from "./skyColor";
import { skyLight } from "./SkyLight";
import {
  SUN_ENERGY,
  uLightTint,
  uMoonVisibility,
  uSunDirection,
} from "./sunAndMoon";

const DISK_RADIUS = 0.00465;
const DISK_EDGE_BRIGHTNESS = 0.55;
const SUN_DISK_BRIGHTNESS = SUN_ENERGY * 4;
const STAR_RADIUS = 0.0012;
const STAR_RADIUS_IN_PIXELS = 1.5;
const STAR_CLOUD_FADE = 4;
const RAINBOW_INNER_COS = Math.cos(MathUtils.degToRad(40.2));
const RAINBOW_OUTER_COS = Math.cos(MathUtils.degToRad(42.6));
const RAINBOW_WIDTH = RAINBOW_INNER_COS - RAINBOW_OUTER_COS;
const RAINBOW_HIGHEST_SUN = Math.sin(MathUtils.degToRad(42));
const RAINBOW_BRIGHTNESS = 0.2;
// where red, green and blue peak across the band
const RAINBOW_HUES = vec3(0.15, 0.5, 0.85);
const RAINBOW_HUE_WIDTH = 0.385;
const FLASH_IN_CLOUDS = vec3(2, 2.15, 2.5);

export const uRainbow = uniform(0);
export const uStarBrightness = uniform(3);

export class Sky extends Mesh<SphereGeometry, NodeMaterial> {
  constructor() {
    super(new SphereGeometry(1, 32, 32), new NodeMaterial());
    const { material } = this;
    const view = cameraViewMatrix.mul(vec4(positionLocal, 0)).xyz;
    const clip = cameraProjectionMatrix.mul(vec4(view, 1)).toVar();
    // on the far plane, behind everything
    material.vertexNode = vec4(clip.xy, clip.w, clip.w);
    material.colorNode = vec4(getBackground(positionLocal), 1);
    material.side = BackSide;
    material.depthWrite = false;
    material.allowOverride = false;
    this.name = "Sky";
    this.frustumCulled = false;
    this.renderOrder = Infinity;
  }
}

export const sampleReflection = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"vec3">
>(([origin, ray]) => {
  const sky = getSkyWithStars(origin, ray);
  return addGround(ray, sky.rgb);
});

const getBackground = Fn<[direction: Node<"vec3">], Node<"vec3">>(
  ([direction]) => {
    const ray = direction.normalize().toVar();
    const sky = getSkyWithStars(cameraPosition, ray).toVar();
    const sun = getDisk(ray, uSunDirection).mul(SUN_DISK_BRIGHTNESS);
    const moonlight = uLightTint.mul(uMoonVisibility);
    const moon = getDisk(ray, uSunDirection.negate()).mul(moonlight);
    const disks = sun.add(moon).mul(sky.a);
    const background = addGround(ray, sky.rgb.add(disks));
    return background.add(getRainbow(ray));
  },
);

// rgb -> sky with its clouds, stars and lightning
// a -> share of the sky behind the clouds that shows
const getSkyWithStars = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"vec4">
>(([origin, ray]) => {
  const sky = getSky(origin, ray).toVar();
  const cloudShare = float(1).sub(sky.a);
  const flash = FLASH_IN_CLOUDS.mul(skyLight.uLightningFlash).mul(cloudShare);
  const stars = getStars(ray, sky.a);
  return vec4(sky.rgb.add(flash).add(stars), sky.a);
});

const addGround = Fn<[ray: Node<"vec3">, sky: Node<"vec3">], Node<"vec3">>(
  ([ray, sky]) => {
    const ground = skyLight.down.div(Math.PI);
    return mix(ground, sky, smoothstep(-0.15, 0, ray.y));
  },
);

const getDisk = Fn<[ray: Node<"vec3">, center: Node<"vec3">], Node<"vec3">>(
  ([ray, center]) => {
    const fromCenter = ray.sub(center).length().toVar();
    const pixel = fwidth(fromCenter);
    const outside = smoothstep(DISK_RADIUS, pixel.add(DISK_RADIUS), fromCenter);
    const share = fromCenter.div(DISK_RADIUS).min(1).toVar();
    const facingViewer = float(1).sub(share.mul(share)).sqrt();
    const brightness = mix(DISK_EDGE_BRIGHTNESS, 1, facingViewer);
    const throughAir = sampleTransmittance(float(OBSERVER_ALTITUDE), center.y);
    return throughAir.mul(brightness).mul(float(1).sub(outside));
  },
);

const getStars = Fn<
  [ray: Node<"vec3">, clearShare: Node<"float">],
  Node<"float">
>(([ray, clearShare]) => {
  const pole = vec3(CELESTIAL_POLE);
  const east = pole.cross(uSunDirection);
  const starRay = vec3(ray.dot(uSunDirection), ray.dot(pole), ray.dot(east));
  // xyz -> direction of the closest star
  // w -> its brightness
  const star = texture(assets.resources.stars, equirectUV(starRay)).toVar();
  const fromStar = starRay.sub(star.xyz).length();
  const pixel = dFdx(ray).length().max(dFdy(ray).length());
  const radius = pixel.mul(STAR_RADIUS_IN_PIXELS).max(STAR_RADIUS).toVar();
  const glow = float(1).sub(smoothstep(0, radius, fromStar));
  // a star widened to fill its pixels gets dimmer, not brighter
  const spread = float(STAR_RADIUS).div(radius).pow2();
  const throughClouds = clearShare.pow(STAR_CLOUD_FADE);
  const brightness = star.w.mul(uStarBrightness).mul(uMoonVisibility);
  return brightness.mul(glow).mul(spread).mul(throughClouds);
});

const getRainbow = Fn<[ray: Node<"vec3">], Node<"vec3">>(([ray]) => {
  const awayFromSun = ray.dot(uSunDirection.negate());
  // 0 at the red outer edge, 1 at the violet inner edge
  const band = awayFromSun.sub(RAINBOW_OUTER_COS).div(RAINBOW_WIDTH);
  const fromHues = band.sub(RAINBOW_HUES).abs();
  const color = float(1).sub(fromHues.div(RAINBOW_HUE_WIDTH)).max(0);
  const sunHeight = uSunDirection.y;
  const sunUp = smoothstep(0, 0.04, sunHeight);
  const sunLow = smoothstep(0, 0.08, float(RAINBOW_HIGHEST_SUN).sub(sunHeight));
  const aboveGround = smoothstep(-0.02, 0.03, ray.y);
  const visibility = uRainbow.mul(sunUp).mul(sunLow).mul(aboveGround);
  const sunlight = skyLight.sunRadiance.mul(skyLight.sunThroughClouds);
  return color.mul(sunlight).mul(visibility).mul(RAINBOW_BRIGHTNESS);
});
