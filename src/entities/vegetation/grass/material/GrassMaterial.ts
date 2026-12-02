import {
  cameraPosition,
  float,
  mix,
  mrt,
  smoothstep,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { config, uniforms } from "../grassConfig";
import type { GrassCompute } from "../compute/GrassCompute";
import {
  GRASS_COLOR,
  GRASS_DIRECT_SUN,
  getGrassAlbedo,
  getGrassColor,
  getGrassLightAngles,
  getGrassNormal,
  getGrassSceneLight,
  getGrassSunFacing,
  getGrassViewSide,
  shadeGrassSurface,
} from "./shading";
import { getGrassPositioning } from "./positioning";
import { WireframeSpriteMaterial } from "../../../../systems/rendering/WireframeMaterials";
import { environment } from "../../../../systems";
import { SNOW_ALBEDO } from "../../../weather/weatherConfig";

const { CLUMP_LOCAL_RADIUS } = config;
const WET_GRASS_DARKENING = 0.8;
const SNOW_BURY_HEIGHT = 0.5;
const SNOW_LINE_SOFTNESS = 0.15;

export class GrassMaterial extends WireframeSpriteMaterial {
  constructor(compute: GrassCompute, lod: number) {
    super();

    this.transparent = false;
    this.stencilWrite = false;
    this.forceSinglePass = true;

    const {
      scaleNode,
      rotationNode,
      positionNode,
      bladeLocalOffset,
      bladeUv,
      bladeHeight,
      bladeHash,
      playerDistanceSquared,
      worldPosition,
      dryness,
      scaleY,
      windProjection,
      bendShape,
    } = getGrassPositioning(compute);
    this.scaleNode = scaleNode;

    this.rotationNode = rotationNode;

    this.positionNode = positionNode;

    const nearDetailMask = float(1).sub(
      smoothstep(
        0,
        uniforms.uAoRadius.mul(uniforms.uAoRadius),
        playerDistanceSquared,
      ),
    );

    const nearDetailOcclusionValue = uniforms.uAoScale
      .mul(0.25)
      .mul(nearDetailMask);

    const variedColor = getGrassColor(dryness);

    const viewOffset = cameraPosition.sub(worldPosition);
    const viewDirection = viewOffset.normalize();
    const viewDirectionXZ = viewOffset.xz.normalize();

    const bladeTone = bladeHash
      .mul(57.3)
      .fract()
      .sub(0.5)
      .mul(uniforms.uBladeToneVariation)
      .add(1);

    const faceExposure = float(1)
      .sub(windProjection.mul(bendShape).mul(uniforms.uWindExposure))
      .clamp(0.5, 1.5);

    const normal = getGrassNormal({
      clumpRadial: bladeLocalOffset.div(CLUMP_LOCAL_RADIUS),
      height: bladeHeight,
      widthCoordinate: bladeUv.x.mul(2).sub(1),
      viewSide: getGrassViewSide(viewDirectionXZ),
    });
    const signedNdotL = getGrassSunFacing(normal);
    const lightAngles = getGrassLightAngles({
      normal,
      viewDirection,
      viewDirectionXZ,
      signedNdotL,
    });
    const sceneLight = getGrassSceneLight(signedNdotL, lightAngles.x);

    const bladeColor = variedColor.mul(faceExposure).mul(bladeTone);
    const bladeGrowth = scaleY.div(uniforms.uBladeMaxScale).clamp();

    const bladeEdgeDistance = bladeUv.x.mul(2).sub(1).abs();

    const edgeOcclusionMask = smoothstep(
      uniforms.uAoRimSmoothness.negate(),
      uniforms.uAoRimSmoothness,
      bladeEdgeDistance,
    );

    const rootOcclusionMask = float(1).sub(smoothstep(0.1, 0.85, bladeHeight));

    const occlusionAmount = nearDetailOcclusionValue
      .mul(edgeOcclusionMask)
      .mul(rootOcclusionMask);

    const detailOcclusion = float(1).sub(occlusionAmount);

    const { uWetness, uSnowCover } = environment;
    const wetTone = mix(1, WET_GRASS_DARKENING, uWetness);
    const wetBladeColor = bladeColor.mul(wetTone);
    const grassAlbedo = getGrassAlbedo(wetBladeColor, bladeHeight);
    const snowLine = uSnowCover.mul(SNOW_BURY_HEIGHT);
    const snowLineStart = snowLine.sub(SNOW_LINE_SOFTNESS);
    const aboveSnow = smoothstep(snowLineStart, snowLine, bladeHeight);
    const buried = float(1).sub(aboveSnow).mul(uSnowCover);
    const albedo = mix(grassAlbedo, SNOW_ALBEDO, buried);
    const shaded = shadeGrassSurface({
      albedo,
      occlusion: detailOcclusion,
      height: bladeHeight,
      sceneLight,
      lightAngles,
    });

    const shadedColor = varying(shaded.element(GRASS_COLOR));
    const shadedDirectSun = varying(shaded.element(GRASS_DIRECT_SUN));

    this.mrtNode = mrt({
      directSun: vec4(
        mix(shadedDirectSun, vec3(0), uniforms.uLodDebugEnabled),
        1,
      ),
      softShadow: vec4(varying(bladeGrowth)),
      surfaceSplash: vec4(0),
    });

    const lodDebugColor = uniforms.uLodDebugColors.element(lod);

    this.colorNode = mix(shadedColor, lodDebugColor, uniforms.uLodDebugEnabled);
  }
}
