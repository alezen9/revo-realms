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
import { getFlash, getSky } from "./skyColor";
import { skyLight } from "./SkyLight";
import {
  SUN_ENERGY,
  uLightTint,
  uMoonDirection,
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
const RAINBOW_HIGHEST_SUN = Math.sin(MathUtils.degToRad(42));
const RAINBOW_BRIGHTNESS = 0.2;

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

export const getReflectedSky = Fn<
  [origin: Node<"vec3">, direction: Node<"vec3">],
  Node<"vec3">
>(([origin, direction]) => {
  const ray = direction.normalize().toVar();
  const sky = getSky(origin, ray).toVar();
  const stars = getStars(ray, sky.a);
  const aboveGround = sky.rgb.add(stars).add(getFlash(sky.a));
  return addGround(ray, aboveGround);
});

const getBackground = Fn<[direction: Node<"vec3">], Node<"vec3">>(
  ([direction]) => {
    const ray = direction.normalize().toVar();
    const sky = getSky(cameraPosition, ray).toVar();
    const sun = getDisk(ray, uSunDirection).mul(SUN_DISK_BRIGHTNESS);
    const moon = getDisk(ray, uMoonDirection)
      .mul(uLightTint)
      .mul(uMoonVisibility);
    const stars = getStars(ray, sky.a);
    const disks = sun.add(moon).mul(sky.a);
    const aboveGround = sky.rgb.add(disks).add(stars).add(getFlash(sky.a));
    return addGround(ray, aboveGround).add(getRainbow(ray));
  },
);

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

// the stars turn with the sun and come out with the moon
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
  // clouds blur a point of light away long before they cover the sky
  const throughClouds = clearShare.pow(STAR_CLOUD_FADE);
  const brightness = star.w.mul(uStarBrightness).mul(uMoonVisibility);
  return brightness.mul(glow).mul(spread).mul(throughClouds);
});

const getRainbow = Fn<[ray: Node<"vec3">], Node<"vec3">>(([ray]) => {
  const antisolarCos = ray.dot(uSunDirection.negate());
  // 0 at the red outer edge, 1 at the violet inner edge, unclamped so every hue fades out past them
  const band = antisolarCos
    .sub(RAINBOW_OUTER_COS)
    .div(RAINBOW_INNER_COS - RAINBOW_OUTER_COS);
  const red = float(1).sub(band.sub(0.15).abs().mul(2.6)).max(0);
  const green = float(1).sub(band.sub(0.5).abs().mul(2.6)).max(0);
  const blue = float(1).sub(band.sub(0.85).abs().mul(2.6)).max(0);
  const sunLow = float(1).sub(
    smoothstep(
      RAINBOW_HIGHEST_SUN - 0.08,
      RAINBOW_HIGHEST_SUN,
      uSunDirection.y,
    ),
  );
  const sunUp = smoothstep(0, 0.04, uSunDirection.y);
  const aboveGround = smoothstep(-0.02, 0.03, ray.y);
  const visibility = uRainbow
    .mul(skyLight.sunThroughClouds)
    .mul(sunLow)
    .mul(sunUp)
    .mul(aboveGround)
    .mul(RAINBOW_BRIGHTNESS);
  return vec3(red, green, blue).mul(skyLight.sunRadiance).mul(visibility);
});
