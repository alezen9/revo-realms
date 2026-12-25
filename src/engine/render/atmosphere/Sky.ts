import { BackSide, Mesh, SphereGeometry } from "three";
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
import { OBSERVER_ALTITUDE_IN_KILOMETERS } from "./luts/atmosphereMedium";
import { sampleTransmittance } from "./luts/TransmittanceLut";
import { getSky } from "./skyColor";
import { skyLight } from "./SkyLight";
import {
  SUN_ENERGY,
  uLightTint,
  uMoonVisibility,
  uSunDirection,
} from "./sunAndMoon";

const DISK_RADIUS_IN_RADIANS = 0.00465;
const DISK_EDGE_BRIGHTNESS = 0.55;
const SUN_DISK_BRIGHTNESS = SUN_ENERGY * 4;
const STAR_RADIUS_IN_RADIANS = 0.0012;
const STAR_RADIUS_IN_PIXELS = 1.5;
const STAR_CLOUD_FADE = 4;

export const uStarBrightness = uniform(3);

export class Sky extends Mesh<SphereGeometry, NodeMaterial> {
  constructor() {
    super(new SphereGeometry(1, 32, 32), new NodeMaterial());
    const { material } = this;
    const view = cameraViewMatrix.mul(vec4(positionLocal, 0)).xyz;
    const clip = cameraProjectionMatrix.mul(vec4(view, 1)).toVar();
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
    return addGround(ray, sky.rgb.add(disks));
  },
);

// rgb -> sky with its clouds and stars
// a -> share of the sky behind the clouds that shows
const getSkyWithStars = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"vec4">
>(([origin, ray]) => {
  const sky = getSky(origin, ray).toVar();
  const stars = getStars(ray, sky.a);
  return vec4(sky.rgb.add(stars), sky.a);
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
    const outside = smoothstep(
      DISK_RADIUS_IN_RADIANS,
      pixel.add(DISK_RADIUS_IN_RADIANS),
      fromCenter,
    );
    const share = fromCenter.div(DISK_RADIUS_IN_RADIANS).min(1).toVar();
    const facingViewer = float(1).sub(share.mul(share)).sqrt();
    const brightness = mix(DISK_EDGE_BRIGHTNESS, 1, facingViewer);
    const throughAir = sampleTransmittance(
      float(OBSERVER_ALTITUDE_IN_KILOMETERS),
      center.y,
    );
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
  const radius = pixel
    .mul(STAR_RADIUS_IN_PIXELS)
    .max(STAR_RADIUS_IN_RADIANS)
    .toVar();
  const glow = float(1).sub(smoothstep(0, radius, fromStar));
  const dimming = float(STAR_RADIUS_IN_RADIANS).div(radius).pow2();
  const throughClouds = clearShare.pow(STAR_CLOUD_FADE);
  const brightness = star.w.mul(uStarBrightness).mul(uMoonVisibility);
  return brightness.mul(glow).mul(dimming).mul(throughClouds);
});
