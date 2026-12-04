import type { Graphics } from "../../../../rendering/Graphics";

import {
  cameraPosition,
  float,
  mix,
  smoothstep,
  varying,
  vec3,
} from "three/tsl";
import { createShadowOutputs } from "../../../../rendering/materials/shadowOutputs";
import { config, uniforms } from "../grassConfig";
import type { GrassCompute } from "../compute/GrassCompute";
import {
  GRASS_COLOR,
  GRASS_DIRECT_SUN,
  GrassLighting,
  getGrassAlbedo,
  getGrassColor,
  getGrassDiffuseSunResponse,
  getGrassNormal,
  getGrassViewSide,
} from "./shading";
import { getGrassPositioning } from "./positioning";
import { SpriteNodeMaterial } from "three/webgpu";

const { CLUMP_LOCAL_RADIUS } = config;

export class GrassMaterial extends SpriteNodeMaterial {
  constructor(
    graphics: Graphics,
    compute: GrassCompute,
    lod: number,
    lighting: GrassLighting,
  ) {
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
    const signedNdotL = normal.dot(graphics.atmosphere.sunDirection);
    const lightAngles = lighting.lightAngles({
      normal,
      viewDirection,
      viewDirectionXZ,
      signedNdotL,
    });
    const diffuseSunResponse = getGrassDiffuseSunResponse(signedNdotL);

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

    const albedo = getGrassAlbedo(bladeColor, bladeHeight);
    const shaded = lighting.shadeSurface({
      albedo,
      occlusion: detailOcclusion,
      height: bladeHeight,
      diffuseSunResponse,
      sunRelief: float(1),
      lightAngles,
    });

    const shadedColor = varying(shaded.element(GRASS_COLOR));
    const shadedDirectSun = varying(shaded.element(GRASS_DIRECT_SUN));

    this.mrtNode = createShadowOutputs(
      mix(shadedDirectSun, vec3(0), uniforms.uLodDebugEnabled),
      {
        fogTransmittance: graphics.atmosphere.fogTransmittance,
        softShadow: varying(bladeGrowth),
      },
    );

    const lodDebugColor = uniforms.uLodDebugColors.element(lod);

    this.colorNode = mix(shadedColor, lodDebugColor, uniforms.uLodDebugEnabled);
  }
}
