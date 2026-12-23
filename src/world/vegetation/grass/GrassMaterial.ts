import { InterpolationSamplingMode, InterpolationSamplingType } from "three";
import {
  cameraPosition,
  exp,
  float,
  instanceIndex,
  mix,
  uniform,
  uv,
  varying,
  vec3,
} from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { createShadowOutputs } from "../../../engine/render/materials/shadowOutputs";
import type { GrassCompute } from "./GrassCompute";
import { applyWeatherToGrass } from "./grassColor";

const LOWEST_SUN = 0.4;
const SUN_THROUGH_TINT = vec3(1.3, 1.1, 0.5);

export class GrassMaterial extends SpriteNodeMaterial {
  readonly uTilt = uniform(0.1);
  readonly uCurve = uniform(0.55);
  readonly uSunBrightness = uniform(1.7);
  readonly uSkyBrightness = uniform(1.5);
  readonly uSunWrap = uniform(0.6);
  readonly uSunThrough = uniform(1);
  readonly uTuftRoundness = uniform(0.8);
  readonly uBladeRoundness = uniform(0.5);
  readonly uShade = uniform(1.1);
  readonly uShortGrassShade = uniform(0.5);

  constructor(compute: GrassCompute) {
    super();
    this.transparent = false;

    const data1 = compute.data1.element(instanceIndex);
    const data2 = compute.data2.element(instanceIndex);
    const data3 = compute.data3.element(instanceIndex);
    const data4 = compute.data4.element(instanceIndex);

    const root = data1.xyz;
    const bladeLength = data1.w;
    const lean = data2.xy;
    const width = data2.z;
    const heightShare = data2.w;
    const color = data3.xyz;
    const sunThrough = data3.w;
    const slope = data4.xy;
    const tiltSeed = data4.z;
    const curveSeed = data4.w;

    const along = uv().y;
    const across = uv().x.mul(2).sub(1);
    const alongSquared = along.mul(along);

    const { uTilt, uCurve } = this;
    const tilt = tiltSeed.sub(0.5).mul(uTilt);
    const curve = curveSeed.sub(0.5).mul(uCurve);

    this.scaleNode = vec3(width, bladeLength, 1);

    this.rotationNode = tilt.add(curve.mul(alongSquared));

    // the tip comes down as it leans, so a blade keeps its length
    const sink = lean
      .dot(lean)
      .div(bladeLength)
      .mul(alongSquared.mul(along))
      .mul(2 / 3);
    const bend = vec3(
      lean.x.mul(alongSquared),
      sink.negate(),
      lean.y.mul(alongSquared),
    );
    this.positionNode = root.add(bend);

    const { uTuftRoundness, uBladeRoundness } = this;
    const { uLightDirection, sunRadiance } = atmosphere;
    const viewDirection = cameraPosition.sub(root).normalize().toVar();
    const bladeSide = vec3(viewDirection.z, 0, viewDirection.x.negate());
    const windTurn = lean.div(bladeLength).mul(along);
    const surfaceTilt = slope.mul(uTuftRoundness).add(windTurn);
    const normal = vec3(surfaceTilt.x.negate(), 1, surfaceTilt.y.negate())
      .normalize()
      .add(bladeSide.mul(across).mul(uBladeRoundness))
      .normalize()
      .toVar();

    const { uShade, uShortGrassShade } = this;
    const reach = mix(float(1).sub(uShortGrassShade), 1, heightShare);
    const depth = float(1).sub(along.mul(reach));
    const sunPath = depth
      .mul(uShade)
      .div(uLightDirection.y.abs().add(LOWEST_SUN));
    const sunReach = exp(sunPath.negate());
    const skyReach = exp(depth.mul(uShade).negate());

    const { uSunWrap, uSunBrightness, uSkyBrightness, uSunThrough } = this;
    const sunFacing = normal
      .dot(uLightDirection)
      .add(uSunWrap)
      .div(uSunWrap.add(1))
      .max(0);
    const albedo = applyWeatherToGrass(color, along).toVar();
    const throughColor = albedo.mul(SUN_THROUGH_TINT).mul(uSunThrough);
    const sunlit = albedo
      .mul(sunFacing)
      .add(throughColor.mul(sunThrough).mul(along))
      .mul(sunReach)
      .mul(sunRadiance)
      .mul(uSunBrightness)
      .toVar();
    const skylit = albedo
      .mul(atmosphere.surfaceIrradiance(normal))
      .mul(skyReach)
      .mul(uSkyBrightness);

    // centroid keeps the color of a blade thinner than a pixel from overshooting
    const { PERSPECTIVE } = InterpolationSamplingType;
    const { CENTROID } = InterpolationSamplingMode;
    this.colorNode = varying(skylit.add(sunlit)).setInterpolation(
      PERSPECTIVE,
      CENTROID,
    );

    this.mrtNode = createShadowOutputs(
      varying(sunlit).setInterpolation(PERSPECTIVE, CENTROID),
    );
  }
}
