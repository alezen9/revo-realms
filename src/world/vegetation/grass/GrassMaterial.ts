import { InterpolationSamplingMode, InterpolationSamplingType } from "three";
import {
  cameraPosition,
  exp,
  float,
  instanceIndex,
  mix,
  smoothstep,
  uv,
  varying,
  vec3,
} from "three/tsl";
import { SpriteNodeMaterial } from "three/webgpu";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { createShadowOutputs } from "../../../engine/render/materials/shadowOutputs";
import { type GrassCompute, grassUniforms } from "./GrassCompute";
import { grassColors } from "./grassColor";

const LOWEST_SUN = 0.4;
const SUN_THROUGH_TINT = vec3(1.3, 1.1, 0.5);

export class GrassMaterial extends SpriteNodeMaterial {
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
    const random1 = data4.z;
    const random2 = data4.w;
    const along = uv().y;
    const across = uv().x.mul(2).sub(1);
    const alongSquared = along.mul(along);

    const { uTilt, uCurve, uTuftRoundness, uBladeRoundness } = grassUniforms;
    const { uShade, uShortGrassShade, uSunWrap } = grassUniforms;
    const { uSunBrightness, uSkyBrightness, uSunThrough } = grassUniforms;

    // shape: a slight tilt and curve of its own, then the wind bends it from the root up
    const tilt = random1.sub(0.5).mul(uTilt);
    const curve = random2.sub(0.5).mul(uCurve);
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

    // light: the grass is one soft surface with hills, a leaning blade turns with the wind
    const { uSunDirection, sunRadiance } = atmosphere;
    const viewDirection = cameraPosition.sub(root).normalize().toVar();
    const bladeSide = vec3(viewDirection.z, 0, viewDirection.x.negate());
    const windTurn = lean.div(bladeLength).mul(along);
    const surfaceTilt = slope.mul(uTuftRoundness).add(windTurn);
    const normal = vec3(surfaceTilt.x.negate(), 1, surfaceTilt.y.negate())
      .normalize()
      .add(bladeSide.mul(across).mul(uBladeRoundness))
      .normalize()
      .toVar();

    // the deeper into the grass, the less light, and a low sun has more grass to get through
    const reach = mix(float(1).sub(uShortGrassShade), 1, heightShare);
    const depth = float(1).sub(along.mul(reach));
    const sunPath = depth
      .mul(uShade)
      .div(uSunDirection.y.abs().add(LOWEST_SUN));
    const sunReach = exp(sunPath.negate());
    const skyReach = exp(depth.mul(uShade).negate());

    const sunFacing = normal
      .dot(uSunDirection)
      .add(uSunWrap)
      .div(uSunWrap.add(1))
      .max(0);
    const tipShare = smoothstep(0.25, 1, along).mul(grassColors.uTipAmount);
    const albedo = mix(color, grassColors.uTip, tipShare).toVar();
    // sun that comes through a blade turns yellower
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
