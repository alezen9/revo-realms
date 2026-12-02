import {
  atan,
  float,
  instanceIndex,
  mix,
  PI2,
  positionGeometry,
  smoothstep,
  sqrt,
  texture,
  uint,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { DoubleSide, MeshBasicNodeMaterial } from "three/webgpu";
import { assets } from "../../../systems";
import { config, uniforms } from "./rainConfig";
import type { RainCompute } from "./RainCompute";
import {
  computeEdgeFade,
  computeSceneFade,
  computeSkyBrightness,
} from "./rainShading";

const {
  SPLASH_SIZE,
  SPLASH_BRIGHTNESS,
  SPLASH_START_SIZE,
  SPLASH_LIFT,
  CROWN_RISE,
  CROWN_RIM_START,
  CROWN_RIM_WOBBLE,
  SPLASH_DEPTH_TOLERANCE_IN_METERS,
  POOL_SIZE,
} = config;
const FORWARD = vec3(0, 0, 1);
const RIM_INNER_SCALE = 1 - CROWN_RIM_WOBBLE;

export class RainSplashMaterial extends MeshBasicNodeMaterial {
  constructor(compute: RainCompute) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = false;
    this.side = DoubleSide;

    const splash = compute.data1.element(
      uint(POOL_SIZE - 1).sub(instanceIndex),
    );
    const look = compute.data4.element(instanceIndex);
    const center = splash.xyz;
    const progress = splash.w;
    const normalXZ = look.xy;
    const sizeRoll = look.z;
    const shapeRoll = look.w;
    const normalXZSquared = normalXZ.dot(normalXZ);
    const normalYSquared = float(1).sub(normalXZSquared).max(0);
    const normalY = sqrt(normalYSquared);
    const normal = vec3(normalXZ.x, normalY, normalXZ.y);
    const tangent = FORWARD.cross(normal).normalize();
    const bitangent = normal.cross(tangent);
    const local = positionGeometry.xy.mul(2);
    const radialDistance = local.length();
    const growth = progress.sqrt();
    const growthShare = mix(SPLASH_START_SIZE, 1, growth);
    const sizeSkew = sizeRoll.mul(sizeRoll);
    const sizeShare = mix(SPLASH_SIZE.min, SPLASH_SIZE.max, sizeSkew);
    const radius = uniforms.uSplashSize.mul(sizeShare).mul(growthShare);
    const crownCurve = radialDistance.mul(radialDistance);
    const settling = float(1).sub(progress);
    const crownHeight = radius.mul(CROWN_RISE).mul(settling);
    const rise = crownCurve.mul(crownHeight).add(SPLASH_LIFT);
    const spread = local.mul(radius);
    const acrossOffset = tangent.mul(spread.x);
    const alongOffset = bitangent.mul(spread.y);
    const riseOffset = normal.mul(rise);
    this.positionNode = center
      .add(acrossOffset)
      .add(alongOffset)
      .add(riseOffset);

    const fade = settling.toVarying();
    const shapeRow = shapeRoll.toVarying();
    const edgeFade = computeEdgeFade(center.xz).toVarying();
    const fromCenter = uv().sub(0.5).mul(2);
    const uvRadius = fromCenter.length();
    const angle = atan(fromCenter.y, fromCenter.x);
    const angleTurns = angle.div(PI2);
    const wobbleUv = vec2(angleTurns, shapeRow);
    // level 0 because the angle seam would otherwise pick the smallest mip
    const wobble = texture(assets.resources.noiseAtlas, wobbleUv, 0).r;
    const rimScale = mix(RIM_INNER_SCALE, 1, wobble);
    const rimRadius = uvRadius.div(rimScale);
    const rim = smoothstep(CROWN_RIM_START, 1, rimRadius);
    const outside = smoothstep(1, 1.1, rimRadius);
    const inside = float(1).sub(outside);
    const crown = rim.mul(inside);
    const sceneFade = computeSceneFade(SPLASH_DEPTH_TOLERANCE_IN_METERS);

    const skyBrightness = computeSkyBrightness();
    const brightnessShare = mix(
      SPLASH_BRIGHTNESS.min,
      SPLASH_BRIGHTNESS.max,
      shapeRow,
    );
    const splashBrightness = skyBrightness.mul(brightnessShare);
    this.colorNode = vec3(splashBrightness);
    this.opacityNode = crown
      .mul(fade)
      .mul(edgeFade)
      .mul(sceneFade)
      .mul(uniforms.uSplashOpacity);
  }
}
