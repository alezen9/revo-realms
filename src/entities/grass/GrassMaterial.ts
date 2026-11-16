import {
  cameraPosition,
  float,
  hash,
  instanceIndex,
  mix,
  mrt,
  smoothstep,
  uv,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import { config, uniforms } from "./grassConfig";
import type { GrassCompute } from "./GrassCompute";
import {
  getGrassAlbedo,
  getGrassColor,
  getGrassLight,
  getGrassNormal,
  getGrassViewSide,
  shadeGrassSurface,
} from "./grassShading";
import { unpackBladeLean, unpackBladeScale } from "./grassData";
import { getBladeLocalOffset } from "./grassBlade";
import { WireframeSpriteMaterial } from "../../systems/rendering/WireframeMaterials";

const {
  CLUMP_COUNT,
  BLADE_COUNT,
  BLADE_HEIGHT,
  CLUMP_LOCAL_RADIUS,
  BEND_CONTROL_POINT,
} = config;

export class GrassMaterial extends WireframeSpriteMaterial {
  constructor(compute: GrassCompute) {
    super();

    this.transparent = false;
    this.stencilWrite = false;
    this.forceSinglePass = true;

    const bladeIndex = compute.visibleIndices.element(instanceIndex);
    const clumpIndex = bladeIndex.mod(CLUMP_COUNT);
    const bladeSlot = bladeIndex.div(CLUMP_COUNT);

    const clumpRoot = compute.clumpRoots.element(clumpIndex);
    const blade = compute.blades.element(bladeIndex);

    const leanXZ = unpackBladeLean(blade).toVar();
    const bladeScale = unpackBladeScale(blade).toVar();
    const scaleY = bladeScale.x;
    const windProjection = bladeScale.y;
    const dryness = clumpRoot.w;

    const bladeLocalOffset = getBladeLocalOffset(bladeSlot, clumpIndex).toVar();
    const rootXZ = clumpRoot.xy.add(bladeLocalOffset);
    const worldPosition = vec3(rootXZ.x, clumpRoot.z, rootXZ.y).toVar();

    const bladeUv = uv();
    const bladeHeight = bladeUv.y;
    const bladeHeightSquared = bladeHeight.mul(bladeHeight);
    const bladeHash = hash(bladeIndex);

    const playerOffset = rootXZ.sub(uniforms.uPlayerPosition.xz);
    const playerDistanceSquared = playerOffset.dot(playerOffset);

    const widthDistanceFactor = smoothstep(
      uniforms.uWidthNearRadius.mul(uniforms.uWidthNearRadius),
      uniforms.uWidthFarRadius.mul(uniforms.uWidthFarRadius),
      playerDistanceSquared,
    );

    const distanceWidthGain = mix(
      1,
      uniforms.uWidthFarGain,
      widthDistanceFactor,
    );

    const bladeWidth = uniforms.uBladeWidth.mul(distanceWidthGain);

    const bladeWidthScale = mix(0.6, 1.6, bladeHash).mul(bladeWidth);

    this.scaleNode = vec3(bladeWidthScale, scaleY, 1);

    const spriteRotationNoise = bladeHash.mul(31.7).fract().mul(2).sub(1);

    const spriteRotation = spriteRotationNoise.mul(
      uniforms.uSpriteRotationRandomness,
    );

    const bendVariation = dryness.add(bladeHash).sub(1).mul(0.25);
    const baseBending = bendVariation
      .mul(uniforms.uBaseBending)
      .mul(bladeHeightSquared);

    this.rotationNode = spriteRotation.add(baseBending);

    const bladeLength = scaleY.mul(BLADE_HEIGHT);
    const bendDrop = leanXZ
      .dot(leanXZ)
      .div(bladeLength.mul(2))
      .mul(uniforms.uBendDropStrength);

    const heightArc = bladeHeight.mul(float(1).sub(bladeHeight));
    const bendControlShape = heightArc.mul(BEND_CONTROL_POINT * 2);

    const bendShape = bendControlShape.add(bladeHeightSquared);

    const bendOffset = vec3(leanXZ.x, bendDrop.negate(), leanXZ.y).mul(
      bendShape,
    );

    this.positionNode = worldPosition.add(bendOffset);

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

    const bladeSurface = varying(
      vec4(
        variedColor.mul(faceExposure).mul(bladeTone),
        scaleY.div(uniforms.uBladeMaxScale).clamp(),
      ),
    );
    const bladeColor = bladeSurface.rgb;

    const lightingGrazing = varying(vec4(light.sceneLight, light.grazing));

    const viewLightingDetail = varying(
      vec4(
        light.backlight,
        light.viewSunAlignment,
        nearDetailOcclusionValue,
        light.skyFacing,
      ),
    );

    const sceneLighting = lightingGrazing.rgb;
    const bladeGrazing = lightingGrazing.a;

    const bladeBacklight = viewLightingDetail.x;
    const bladeViewSunAlignment = viewLightingDetail.y;
    const nearDetailOcclusion = viewLightingDetail.z;
    const bladeSkyFacing = viewLightingDetail.w;

    const bladeEdgeDistance = bladeUv.x.mul(2).sub(1).abs();

    const edgeOcclusionMask = smoothstep(
      uniforms.uAoRimSmoothness.negate(),
      uniforms.uAoRimSmoothness,
      bladeEdgeDistance,
    );

    const rootOcclusionMask = float(1).sub(smoothstep(0.1, 0.85, bladeHeight));

    const occlusionAmount = nearDetailOcclusion
      .mul(edgeOcclusionMask)
      .mul(rootOcclusionMask);

    const detailOcclusion = float(1).sub(occlusionAmount);

    const shaded = shadeGrassSurface({
      albedo: getGrassAlbedo(bladeColor, bladeHeight),
      occlusion: detailOcclusion,
      height: bladeHeight,
      sceneLight: sceneLighting,
      skyFacing: bladeSkyFacing,
      grazing: bladeGrazing,
      backlight: bladeBacklight,
      viewSunAlignment: bladeViewSunAlignment,
    });

    this.mrtNode = mrt({
      directSun: vec4(
        mix(shaded.directSun, vec3(0), uniforms.uLodDebugEnabled),
        1,
      ),
      softShadow: vec4(bladeSurface.a),
    });

    const lodIndex = instanceIndex.div(BLADE_COUNT);

    const lodDebugColor = uniforms.uLodDebugColors.element(lodIndex);

    this.colorNode = mix(
      shaded.color,
      lodDebugColor,
      uniforms.uLodDebugEnabled,
    );
  }
}
