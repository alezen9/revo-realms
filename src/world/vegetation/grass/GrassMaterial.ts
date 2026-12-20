import {
  array,
  cameraPosition,
  cameraWorldMatrix,
  float,
  Fn,
  hash,
  instanceIndex,
  mix,
  positionView,
  saturate,
  smoothstep,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type ArrayNode, type Node, SpriteNodeMaterial } from "three/webgpu";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { framePipeline } from "../../../engine/render/FramePipeline";
import { createShadowOutputs } from "../../../engine/render/materials/shadowOutputs";
import {
  BEND_CONTROL_POINT,
  BLADE_HEIGHT,
  CLUMP_COUNT,
  CLUMP_LOCAL_RADIUS,
  GrassCompute,
  getBladeLocalOffset,
  grassUniforms,
  unpackBladeLean,
  unpackBladeScale,
} from "./GrassCompute";

export class GrassMaterial extends SpriteNodeMaterial {
  constructor(compute: GrassCompute, lod: number, lighting: GrassLighting) {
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
        grassUniforms.uAoRadius.mul(grassUniforms.uAoRadius),
        playerDistanceSquared,
      ),
    );

    const nearDetailOcclusionValue = grassUniforms.uAoScale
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
      .mul(grassUniforms.uBladeToneVariation)
      .add(1);

    const faceExposure = float(1)
      .sub(windProjection.mul(bendShape).mul(grassUniforms.uWindExposure))
      .clamp(0.5, 1.5);

    const normal = getGrassNormal({
      clumpRadial: bladeLocalOffset.div(CLUMP_LOCAL_RADIUS),
      height: bladeHeight,
      widthCoordinate: bladeUv.x.mul(2).sub(1),
      viewSide: getGrassViewSide(viewDirectionXZ),
    });
    const signedNdotL = normal.dot(atmosphere.uSunDirection);
    const lightAngles = lighting.lightAngles({
      normal,
      viewDirection,
      viewDirectionXZ,
      signedNdotL,
    });
    const diffuseSunResponse = getGrassDiffuseSunResponse(signedNdotL);

    const bladeColor = variedColor.mul(faceExposure).mul(bladeTone);
    const bladeGrowth = scaleY.div(grassUniforms.uBladeMaxScale).clamp();

    const bladeEdgeDistance = bladeUv.x.mul(2).sub(1).abs();

    const edgeOcclusionMask = smoothstep(
      grassUniforms.uAoRimSmoothness.negate(),
      grassUniforms.uAoRimSmoothness,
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
      normal,
      occlusion: detailOcclusion,
      height: bladeHeight,
      diffuseSunResponse,
      sunRelief: float(1),
      lightAngles,
    });

    const directSun = shaded.element(GRASS_DIRECT_SUN);
    const vertexPosition = vec4(positionView, 1);
    const vertexWorld = cameraWorldMatrix.mul(vertexPosition).xyz;
    const sunlight = framePipeline.shadowPass.sampleSunlight(vertexWorld);
    const occludedSun = directSun.mul(float(1).sub(sunlight));
    const litColor = shaded.element(GRASS_COLOR);
    const shadedColor = varying(litColor.sub(occludedSun).max(0));

    // blades are thinner than a pixel, so they shade their own vertices
    this.mrtNode = createShadowOutputs(vec3(0), {
      softShadow: varying(bladeGrowth),
    });

    const lodDebugColor = grassUniforms.uLodDebugColors.element(lod);

    this.colorNode = mix(
      shadedColor,
      lodDebugColor,
      grassUniforms.uLodDebugEnabled,
    );
  }
}

type GrassNormalInput = {
  clumpRadial: Node<"vec2">;
  height: Node<"float">;
  widthCoordinate: Node<"float">;
  viewSide: Node<"vec3">;
};

type GrassGroundInput = {
  albedo: Node<"vec3">;
  normal: Node<"vec3">;
  geometryNormal: Node<"vec3">;
  worldPosition: Node<"vec3">;
};

type GrassLightInput = {
  normal: Node<"vec3">;
  viewDirection: Node<"vec3">;
  viewDirectionXZ: Node<"vec2">;
  signedNdotL: Node<"float">;
};

type GrassSurfaceInput = {
  albedo: Node<"vec3">;
  normal: Node<"vec3">;
  occlusion: Node<"float">;
  height: Node<"float">;
  diffuseSunResponse: Node<"float">;
  sunRelief: Node<"float">;
  lightAngles: Node<"vec3">;
};

const GROUND_HEIGHT = 0.7;
const GROUND_WIDTH_SAMPLES = [-1, 0, 1];
export const GRASS_COLOR = 0;
export const GRASS_DIRECT_SUN = 1;

const getGrassViewSide = Fn<[viewDirectionXZ: Node<"vec2">], Node<"vec3">>(
  ([viewDirectionXZ]) => vec3(viewDirectionXZ.y, 0, viewDirectionXZ.x.negate()),
);

const getGrassNormal = Fn<GrassNormalInput, Node<"vec3">>((input) => {
  const { clumpRadial, height, widthCoordinate, viewSide } = input;
  const tuftRadial = clumpRadial.mul(grassUniforms.uTuftRoundness);
  const tuftNormal = vec3(tuftRadial.x, height.add(0.5), tuftRadial.y);
  const widthBend = widthCoordinate.mul(grassUniforms.uWidthRoundness);
  const widthNormal = viewSide.mul(widthBend);
  return tuftNormal.normalize().add(widthNormal).normalize();
});

const getGrassColor = Fn<[positionNoise: Node<"float">], Node<"vec3">>(
  ([positionNoise]) => {
    const colorVariation = mix(
      1,
      positionNoise,
      grassUniforms.uColorVariationStrength,
    );

    const greenColor = mix(
      grassUniforms.uBaseColorDark,
      grassUniforms.uBaseColor,
      colorVariation,
    );

    const rustMask = positionNoise
      .mul(float(1).sub(positionNoise))
      .mul(4)
      .mul(grassUniforms.uRustVariationStrength);

    const warmMask = positionNoise
      .sub(0.6)
      .mul(2.5)
      .clamp()
      .mul(grassUniforms.uWarmVariationStrength);

    return mix(
      mix(greenColor, grassUniforms.uRustColor, rustMask),
      grassUniforms.uWarmColor,
      warmMask,
    );
  },
);

const getGrassAlbedo = Fn<
  [color: Node<"vec3">, height: Node<"float">],
  Node<"vec3">
>(([color, height]) =>
  mix(
    color,
    grassUniforms.uTipColor,
    smoothstep(0.25, 1, height).mul(grassUniforms.uColorMixFactor),
  ),
);

const getGrassDiffuseSunResponse = Fn<
  [signedNdotL: Node<"float">],
  Node<"float">
>(([signedNdotL]) =>
  mix(0.35, 1, mix(0.65, signedNdotL.abs(), grassUniforms.uDiffuseContrast)),
);

export class GrassLighting {
  readonly lightAngles = Fn<GrassLightInput, Node<"vec3">>((input) => {
    const { normal, viewDirection, viewDirectionXZ, signedNdotL } = input;
    const viewFacing = normal.dot(viewDirection).abs().clamp();
    const grazing = float(1).sub(viewFacing);
    const backlight = saturate(signedNdotL.negate());
    const viewSunDot = viewDirectionXZ.dot(atmosphere.sunDirectionXZ.negate());
    const viewSunAlignment = viewSunDot.mul(0.5).add(0.5).clamp();

    return vec3(grazing, backlight, viewSunAlignment);
  });

  readonly shadeSurface = Fn<GrassSurfaceInput, ArrayNode<"vec3">>((input) => {
    const {
      albedo,
      normal,
      occlusion,
      height,
      diffuseSunResponse,
      sunRelief,
      lightAngles,
    } = input;
    const { x: grazing, y: backlight, z: viewSunAlignment } = lightAngles;

    const detailStrength = smoothstep(0.1, 0.9, height);

    const sheenAlignment = mix(0.25, 1, viewSunAlignment);
    const sheenStrength = grazing
      .mul(grazing)
      .mul(sheenAlignment)
      .mul(grassUniforms.uHighlightStrength)
      .mul(detailStrength);
    const { sunRadiance, sunColor, sunIntensity } = atmosphere;
    const sheen = sunRadiance.mul(sheenStrength);

    const transmittedColor = mix(albedo, sunColor, 0.55);
    const backlightResponse = mix(0.35, 1, backlight);
    const transmittedStrength = viewSunAlignment
      .mul(backlightResponse)
      .mul(grassUniforms.uBacklightStrength)
      .mul(sunIntensity.min(1))
      .mul(detailStrength);
    const transmitted = transmittedColor.mul(transmittedStrength);

    const litAlbedo = albedo.mul(occlusion);
    const ambient = atmosphere
      .surfaceIrradiance(normal)
      .mul(grassUniforms.uLightExposure);
    const sunLight = sunRadiance
      .mul(diffuseSunResponse)
      .mul(grassUniforms.uLightExposure);
    const directSun = litAlbedo
      .mul(sunLight)
      .add(sheen)
      .add(transmitted)
      .mul(sunRelief);
    const color = litAlbedo.mul(ambient).add(directSun);
    return array([color, directSun]);
  });

  readonly shadeGround = Fn<GrassGroundInput, ArrayNode<"vec3">>((input) => {
    const { albedo, normal, geometryNormal, worldPosition } = input;
    const height = float(GROUND_HEIGHT);
    const viewOffset = cameraPosition.sub(worldPosition);
    const viewDirection = viewOffset.normalize();
    const viewDirectionXZ = viewOffset.xz.normalize();
    const viewSide = getGrassViewSide(viewDirectionXZ);

    let diffuseSunResponse: Node<"float"> = float(0);
    let lightAngles: Node<"vec3"> = vec3(0);
    let skyNormal: Node<"vec3"> = vec3(0);
    for (const widthCoordinate of GROUND_WIDTH_SAMPLES) {
      const grassNormal = getGrassNormal({
        clumpRadial: vec2(0),
        height,
        widthCoordinate: float(widthCoordinate),
        viewSide,
      });
      const signedNdotL = grassNormal.dot(atmosphere.uSunDirection);
      const angles = this.lightAngles({
        normal: grassNormal,
        viewDirection,
        viewDirectionXZ,
        signedNdotL,
      });
      diffuseSunResponse = diffuseSunResponse.add(
        getGrassDiffuseSunResponse(signedNdotL),
      );
      lightAngles = lightAngles.add(angles);
      skyNormal = skyNormal.add(grassNormal);
    }
    const sampleWeight = 1 / GROUND_WIDTH_SAMPLES.length;

    const { uSunDirection } = atmosphere;
    const detailSunFacing = normal.dot(uSunDirection).max(0);
    const surfaceSunFacing = geometryNormal.dot(uSunDirection).max(0.05);
    const sunRelief = detailSunFacing.div(surfaceSunFacing).clamp(0, 2);

    return this.shadeSurface({
      albedo,
      normal: skyNormal.mul(sampleWeight),
      occlusion: float(1),
      height,
      diffuseSunResponse: diffuseSunResponse.mul(sampleWeight),
      sunRelief,
      lightAngles: lightAngles.mul(sampleWeight),
    });
  });
}

const getGrassPositioning = (compute: GrassCompute) => {
  const bladeIndex = compute.data6.element(instanceIndex);
  const clumpIndex = bladeIndex.mod(CLUMP_COUNT);
  const bladeSlot = bladeIndex.div(CLUMP_COUNT);

  const clumpRoot = compute.data1.element(clumpIndex);
  const blade = compute.data5.element(bladeIndex);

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

  const playerOffset = rootXZ.sub(grassUniforms.uPlayerPosition.xz);
  const playerDistanceSquared = playerOffset.dot(playerOffset);

  const widthDistanceFactor = smoothstep(
    grassUniforms.uWidthNearRadius.mul(grassUniforms.uWidthNearRadius),
    grassUniforms.uWidthFarRadius.mul(grassUniforms.uWidthFarRadius),
    playerDistanceSquared,
  );

  const distanceWidthGain = mix(
    1,
    grassUniforms.uWidthFarGain,
    widthDistanceFactor,
  );

  const bladeWidth = grassUniforms.uBladeWidth.mul(distanceWidthGain);

  const bladeWidthScale = mix(0.6, 1.6, bladeHash).mul(bladeWidth);

  const scaleNode = vec3(bladeWidthScale, scaleY, 1);

  const spriteRotationNoise = bladeHash.mul(31.7).fract().mul(2).sub(1);

  const spriteRotation = spriteRotationNoise.mul(
    grassUniforms.uSpriteRotationRandomness,
  );

  const bendVariation = dryness.add(bladeHash).sub(1).mul(0.25);
  const baseBending = bendVariation
    .mul(grassUniforms.uBaseBending)
    .mul(bladeHeightSquared);

  const rotationNode = spriteRotation.add(baseBending);

  const bladeLength = scaleY.mul(BLADE_HEIGHT);
  const leanLengthSquared = leanXZ.dot(leanXZ);
  const leanPerBladeLength = leanLengthSquared.sqrt().div(bladeLength);
  const strongBendFactor = smoothstep(0.15, 0.65, leanPerBladeLength);

  const bendControlPoint = mix(BEND_CONTROL_POINT, 0.07, strongBendFactor);
  const bendControlWeight = bendControlPoint.mul(3);
  const bendShape = bladeHeightSquared.mul(
    bladeHeight.mul(float(1).sub(bendControlWeight)).add(bendControlWeight),
  );

  const bendDrop = leanLengthSquared
    .div(bladeLength.mul(2))
    .mul(grassUniforms.uBendDropStrength);
  const tipDropShape = bladeHeightSquared.mul(bladeHeightSquared);
  const dropShape = mix(bendShape, tipDropShape, strongBendFactor);

  const horizontalBendXZ = leanXZ.mul(bendShape);
  const verticalBend = bendDrop.mul(dropShape).negate();
  const bendOffset = vec3(horizontalBendXZ.x, verticalBend, horizontalBendXZ.y);

  const positionNode = worldPosition.add(bendOffset);

  return {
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
  };
};
