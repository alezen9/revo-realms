import {
  cameraFar,
  cameraNear,
  cameraPosition,
  float,
  hash,
  instanceIndex,
  mix,
  perspectiveDepthToViewZ,
  positionGeometry,
  positionView,
  screenUV,
  smoothstep,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { DoubleSide, MeshBasicNodeMaterial } from "three/webgpu";
import { graphics, lighting } from "../../../systems";
import { uniforms as weatherUniforms } from "../weatherConfig";
import { config, uniforms } from "./snowConfig";
import type { SnowCompute } from "./SnowCompute";

const {
  SMALLEST_CRYSTAL_IN_MILLIMETERS,
  LARGEST_CRYSTAL_IN_MILLIMETERS,
  SMALLEST_AGGREGATE_IN_MILLIMETERS,
  LARGEST_AGGREGATE_IN_MILLIMETERS,
  ALBEDO,
  SOFT_DEPTH_IN_METERS,
  NEAR_FADE_START_IN_METERS,
  NEAR_FADE_END_IN_METERS,
} = config;
const UP = vec3(0, 1, 0);
const QUAD_CENTER = vec2(0.5);
const SUN_SPHERE_SHARE = 0.25;

export class SnowMaterial extends MeshBasicNodeMaterial {
  constructor(compute: SnowCompute) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = false;
    this.side = DoubleSide;

    const flake = compute.data1.element(instanceIndex);
    const position = flake.xyz;
    const flakeRoll = hash(instanceIndex);
    const crystalDiameter = mix(
      SMALLEST_CRYSTAL_IN_MILLIMETERS,
      LARGEST_CRYSTAL_IN_MILLIMETERS,
      flakeRoll,
    );
    const aggregateDiameter = mix(
      SMALLEST_AGGREGATE_IN_MILLIMETERS,
      LARGEST_AGGREGATE_IN_MILLIMETERS,
      flakeRoll,
    );
    const diameterInMillimeters = mix(
      crystalDiameter,
      aggregateDiameter,
      uniforms.uAggregation,
    );
    const diameter = diameterInMillimeters.mul(0.001).mul(uniforms.uFlakeScale);
    const corner = positionGeometry.xy;
    const toCamera = cameraPosition.sub(position);
    const viewDistance = toCamera.length();
    const viewDirection = toCamera.div(viewDistance);
    const pixelSize = viewDistance.mul(weatherUniforms.uPixelAngle);

    const flakeSize = diameter.max(pixelSize);
    const side = UP.cross(viewDirection).normalize();
    const up = viewDirection.cross(side);
    const sideOffset = side.mul(corner.x);
    const upOffset = up.mul(corner.y);
    const cornerOffset = sideOffset.add(upOffset).mul(flakeSize);
    this.positionNode = position.add(cornerOffset);

    const sizeShare = diameter.div(flakeSize);
    const areaCoverage = sizeShare.mul(sizeShare).toVarying();
    const life = flake.w.toVarying();
    const quadUv = uv();
    const centerDistance = quadUv.distance(QUAD_CENTER).mul(2);
    const disc = float(1).sub(smoothstep(0.4, 1, centerDistance));

    const sceneDepthSample = graphics.mainSceneDepthNode.sample(screenUV).r;
    const sceneViewZ = perspectiveDepthToViewZ(
      sceneDepthSample,
      cameraNear,
      cameraFar,
    );
    const sceneDistance = sceneViewZ.negate();
    const fragmentDistance = positionView.z.negate();
    const depthGap = sceneDistance.sub(fragmentDistance);
    const depthFade = depthGap.div(SOFT_DEPTH_IN_METERS).clamp();
    const nearFade = smoothstep(
      NEAR_FADE_START_IN_METERS,
      NEAR_FADE_END_IN_METERS,
      fragmentDistance,
    );

    // a falling flake is lit by the whole sky dome above it, not half ground
    const hemiSky = lighting.uHemiSkyColor.rgb;
    const hemiIrradiance = hemiSky.mul(lighting.uHemiIntensity);
    const sunIrradiance =
      lighting.uDirectLightRadiance.rgb.mul(SUN_SPHERE_SHARE);
    const irradiance = hemiIrradiance.add(sunIrradiance);
    const reflectance = ALBEDO / Math.PI;
    this.colorNode = irradiance.mul(reflectance);
    this.opacityNode = disc
      .mul(areaCoverage)
      .mul(depthFade)
      .mul(nearFade)
      .mul(life)
      .mul(uniforms.uOpacity);
  }
}
