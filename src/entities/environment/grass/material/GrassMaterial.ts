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
  getGrassAlbedo,
  getGrassColor,
  getGrassLight,
  getGrassNormal,
  getGrassViewSide,
  shadeGrassSurface,
} from "./shading";
import { getGrassPositioning } from "./positioning";
import { WireframeSpriteMaterial } from "../../../../systems/rendering/WireframeMaterials";

const { CLUMP_LOCAL_RADIUS } = config;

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

    const light = getGrassLight({
      normal: getGrassNormal({
        clumpRadial: bladeLocalOffset.div(CLUMP_LOCAL_RADIUS),
        height: bladeHeight,
        widthCoordinate: bladeUv.x.mul(2).sub(1),
        viewSide: getGrassViewSide(viewDirectionXZ),
      }),
      viewDirection,
      viewDirectionXZ,
    });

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

    const shaded = shadeGrassSurface({
      albedo: getGrassAlbedo(bladeColor, bladeHeight),
      occlusion: detailOcclusion,
      height: bladeHeight,
      sceneLight: light.sceneLight,
      skyFacing: light.skyFacing,
      grazing: light.grazing,
      backlight: light.backlight,
      viewSunAlignment: light.viewSunAlignment,
    });

    const shadedColor = varying(shaded.color);
    const shadedDirectSun = varying(shaded.directSun);

    this.mrtNode = mrt({
      directSun: vec4(
        mix(shadedDirectSun, vec3(0), uniforms.uLodDebugEnabled),
        1,
      ),
      softShadow: vec4(varying(bladeGrowth)),
    });

    const lodDebugColor = uniforms.uLodDebugColors.element(lod);

    this.colorNode = mix(shadedColor, lodDebugColor, uniforms.uLodDebugEnabled);
  }
}
