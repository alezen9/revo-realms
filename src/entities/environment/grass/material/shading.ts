import {
  Fn,
  array,
  cameraPosition,
  float,
  mix,
  saturate,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { ArrayNode, Node } from "three/webgpu";
import { graphics } from "../../../../systems";
import { uniforms } from "../grassConfig";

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
  occlusion: Node<"float">;
  height: Node<"float">;
  sceneLight: Node<"vec3">;
  lightAngles: Node<"vec4">;
};

const GROUND_HEIGHT = 0.7;
const GROUND_WIDTH_SAMPLES = [-1, 0, 1];
export const GRASS_COLOR = 0;
export const GRASS_DIRECT_SUN = 1;

export const getGrassViewSide = Fn<
  [viewDirectionXZ: Node<"vec2">],
  Node<"vec3">
>(([viewDirectionXZ]) =>
  vec3(viewDirectionXZ.y, 0, viewDirectionXZ.x.negate()),
);

export const getGrassNormal = Fn<GrassNormalInput, Node<"vec3">>((input) => {
  const { clumpRadial, height, widthCoordinate, viewSide } = input;
  const tuftRadial = clumpRadial.mul(uniforms.uTuftRoundness);
  const tuftNormal = vec3(tuftRadial.x, height.add(0.5), tuftRadial.y);
  const widthBend = widthCoordinate.mul(uniforms.uWidthRoundness);
  const widthNormal = viewSide.mul(widthBend);
  return tuftNormal.normalize().add(widthNormal).normalize();
});

export const getGrassColor = Fn<[positionNoise: Node<"float">], Node<"vec3">>(
  ([positionNoise]) => {
    const colorVariation = mix(
      1,
      positionNoise,
      uniforms.uColorVariationStrength,
    );

    const greenColor = mix(
      uniforms.uBaseColorDark,
      uniforms.uBaseColor,
      colorVariation,
    );

    const rustMask = positionNoise
      .mul(float(1).sub(positionNoise))
      .mul(4)
      .mul(uniforms.uRustVariationStrength);

    const warmMask = positionNoise
      .sub(0.6)
      .mul(2.5)
      .clamp()
      .mul(uniforms.uWarmVariationStrength);

    return mix(
      mix(greenColor, uniforms.uRustColor, rustMask),
      uniforms.uWarmColor,
      warmMask,
    );
  },
);

export const getGrassAlbedo = Fn<
  [color: Node<"vec3">, height: Node<"float">],
  Node<"vec3">
>(([color, height]) =>
  mix(
    color,
    uniforms.uTipColor,
    smoothstep(0.25, 1, height).mul(uniforms.uColorMixFactor),
  ),
);

const getGrassSkyLight = Fn<[skyFacing: Node<"float">], Node<"vec3">>(
  ([skyFacing]) => {
    const { groundAmbientColor, skyAmbientColor, ambientIntensity } =
      graphics.atmosphere;
    const skyColor = mix(groundAmbientColor, skyAmbientColor, skyFacing);
    return skyColor.mul(ambientIntensity).mul(uniforms.uLightExposure);
  },
);

export const getGrassSunFacing = Fn<[normal: Node<"vec3">], Node<"float">>(
  ([normal]) => normal.dot(graphics.atmosphere.sunDirection),
);

export const getGrassSceneLight = Fn<
  [signedNdotL: Node<"float">, skyFacing: Node<"float">],
  Node<"vec3">
>(([signedNdotL, skyFacing]) => {
  const diffuseFacing = mix(0.65, signedNdotL.abs(), uniforms.uDiffuseContrast);
  const diffuseLight = mix(0.35, 1, diffuseFacing);
  const sunLight = graphics.atmosphere.sunRadiance
    .mul(diffuseLight)
    .mul(uniforms.uLightExposure);
  return getGrassSkyLight(skyFacing).add(sunLight);
});

export const getGrassLightAngles = Fn<GrassLightInput, Node<"vec4">>(
  (input) => {
    const { normal, viewDirection, viewDirectionXZ, signedNdotL } = input;
    const skyFacing = normal.y.mul(0.5).add(0.5);
    const viewFacing = normal.dot(viewDirection).abs().clamp();
    const grazing = float(1).sub(viewFacing);
    const backlight = saturate(signedNdotL.negate());
    const viewSunDot = viewDirectionXZ.dot(
      graphics.atmosphere.sunDirectionXZ.negate(),
    );
    const viewSunAlignment = viewSunDot.mul(0.5).add(0.5).clamp();

    return vec4(skyFacing, grazing, backlight, viewSunAlignment);
  },
);

export const shadeGrassSurface = Fn<GrassSurfaceInput, ArrayNode<"vec3">>(
  (input) => {
    const { albedo, occlusion, height, sceneLight, lightAngles } = input;
    const {
      x: skyFacing,
      y: grazing,
      z: backlight,
      w: viewSunAlignment,
    } = lightAngles;

    const detailStrength = smoothstep(0.1, 0.9, height);

    const sheenAlignment = mix(0.25, 1, viewSunAlignment);
    const sheenStrength = grazing
      .mul(grazing)
      .mul(sheenAlignment)
      .mul(uniforms.uHighlightStrength)
      .mul(detailStrength);
    const { sunRadiance, sunColor, sunIntensity } = graphics.atmosphere;
    const sheen = sunRadiance.mul(sheenStrength);

    const transmittedColor = mix(albedo, sunColor, 0.55);
    const backlightResponse = mix(0.35, 1, backlight);
    const transmittedStrength = viewSunAlignment
      .mul(backlightResponse)
      .mul(uniforms.uBacklightStrength)
      .mul(sunIntensity.min(1))
      .mul(detailStrength);
    const transmitted = transmittedColor.mul(transmittedStrength);

    const litAlbedo = albedo.mul(occlusion);
    const sunLight = sceneLight.sub(getGrassSkyLight(skyFacing));

    const color = litAlbedo.mul(sceneLight).add(sheen).add(transmitted);
    const directSun = litAlbedo.mul(sunLight).add(sheen).add(transmitted);
    return array([color, directSun]);
  },
);

export const shadeGrassGround = Fn<GrassGroundInput, ArrayNode<"vec3">>(
  (input) => {
    const { albedo, normal, geometryNormal, worldPosition } = input;
    const height = float(GROUND_HEIGHT);
    const viewOffset = cameraPosition.sub(worldPosition);
    const viewDirection = viewOffset.normalize();
    const viewDirectionXZ = viewOffset.xz.normalize();
    const viewSide = getGrassViewSide(viewDirectionXZ);

    let sceneLight: Node<"vec3"> = vec3(0);
    let lightAngles: Node<"vec4"> = vec4(0);
    for (const widthCoordinate of GROUND_WIDTH_SAMPLES) {
      const grassNormal = getGrassNormal({
        clumpRadial: vec2(0),
        height,
        widthCoordinate: float(widthCoordinate),
        viewSide,
      });
      const signedNdotL = getGrassSunFacing(grassNormal);
      const angles = getGrassLightAngles({
        normal: grassNormal,
        viewDirection,
        viewDirectionXZ,
        signedNdotL,
      });
      sceneLight = sceneLight.add(getGrassSceneLight(signedNdotL, angles.x));
      lightAngles = lightAngles.add(angles);
    }
    const sampleWeight = 1 / GROUND_WIDTH_SAMPLES.length;

    const ground = shadeGrassSurface({
      albedo,
      occlusion: float(1),
      height,
      sceneLight: sceneLight.mul(sampleWeight),
      lightAngles: lightAngles.mul(sampleWeight),
    });

    const { sunDirection } = graphics.atmosphere;
    const detailSunFacing = normal.dot(sunDirection).max(0);
    const surfaceSunFacing = geometryNormal.dot(sunDirection).max(0.05);
    const relief = detailSunFacing.div(surfaceSunFacing).clamp(0, 2);

    const unadjustedSun = ground.element(GRASS_DIRECT_SUN);
    const directSun = unadjustedSun.mul(relief);
    const color = ground.element(GRASS_COLOR).sub(unadjustedSun).add(directSun);
    return array([color, directSun]);
  },
);
