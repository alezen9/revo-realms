import {
  cameraPosition,
  float,
  Fn,
  If,
  int,
  max,
  mix,
  normalMap,
  normalWorld,
  normalWorldGeometry,
  positionWorld,
  reflect,
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Node, type TextureNode } from "three/webgpu";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import {
  GRASS_COLOR,
  GRASS_DIRECT_SUN,
  shadeGrassGround,
} from "../vegetation/grass/material/shading";
import { assets, environment, graphics, lighting } from "../../systems";
import { computeRainRippleSlope } from "../water/waterRainRipples";
import { SNOW_ALBEDO } from "../weather/weatherConfig";
import { gameTime } from "../../systems/time/gameTime";
import { computeMapUvByPosition } from "../vegetation/terrain";
import { config, uniforms } from "./terrainConfig";

const { GRASS_GROUND_SOFTNESS } = config;
const DIRT_LAYER = int(0);
const GRAVEL_LAYER = int(1);
const SAND_LAYER = int(2);
const MUD_LAYER = int(3);
const GROUND_POROSITY = vec4(0.6, 0.3, 0.85, 0.5);
const SEALED_WET_DARKENING = 0.8;
const POROUS_WET_DARKENING = 0.45;
const PUDDLE_DARKENING = 0.4;
const PUDDLE_PLACEMENT_IN_METERS = 24;
const PUDDLE_DETAIL_IN_METERS = 6;
const PUDDLE_DETAIL_SHARE = 0.3;
const PUDDLE_NOISE_WEIGHTS = vec4(0.35, 0.65, 0, 0);
const PUDDLE_GROUND_DIP = 0.012;
const PUDDLE_SLOPE_PENALTY = 1.5;
// above these the two scale noise covers 0.1% and 7% of the ground, so only peaks fill
const EMPTY_PUDDLE_THRESHOLD = 0.713;
const FULL_PUDDLE_THRESHOLD = 0.649;
const PUDDLE_EDGE = 0.04;
const PUDDLE_FADE_LEVEL = 0.2;
const WATER_REFLECTANCE_AT_NORMAL = 0.02;
const PUDDLE_SHININESS = 900;
const PUDDLE_GLINT = 6;
const SNOW_SLOPE_START = 0.55;
const SNOW_SLOPE_FULL = 0.85;
const SNOW_PATCH_IN_METERS = 6;
const EMPTY_SNOW_THRESHOLD = 0.8;
const FULL_SNOW_THRESHOLD = 0.25;
const SNOW_PATCH_EDGE = 0.06;

type CausticsArgs = [
  mapUv: Node<"vec2">,
  waterDepth: Node<"float">,
  waterMask: Node<"float">,
];

const computeCausticsColor = Fn<CausticsArgs, Node<"vec3">>(
  ([mapUv, waterDepth, waterMask]) => {
    const causticsColor = vec3(0).toVar();
    If(waterMask, () => {
      const causticsTime = gameTime.mul(0.15);
      const causticsUv1 = mapUv
        .mul(uniforms.uCausticsUv1Scale)
        .add(vec2(causticsTime, 0))
        .fract();
      const noiseA = texture(assets.resources.noiseAtlas, causticsUv1, 1).a;
      const causticsUv2 = mapUv
        .mul(uniforms.uCausticsUv2Scale)
        .add(vec2(0, causticsTime.negate()))
        .fract();
      const noiseB = texture(assets.resources.noiseAtlas, causticsUv2, 3).a;
      const caustics = noiseA.add(noiseB);
      const causticsCubed = caustics.mul(caustics).mul(caustics);
      const depthFalloff = smoothstep(-1, 7.5, waterDepth);
      const depthFade = float(1).sub(depthFalloff);
      const adjustedCaustics = causticsCubed.mul(depthFade);
      const causticsHighlightColor = vec3(0.3, 0.4, 0.5).mul(
        uniforms.uCausticsHighlightScale,
      );
      causticsColor.assign(causticsHighlightColor.mul(adjustedCaustics));
    });
    return causticsColor;
  },
);

type GroundWaterArgs = [
  noiseAtlas: TextureNode,
  groundHeight: Node<"float">,
  puddleAllowance: Node<"float">,
];

// x -> wetness, y -> puddle
const computeGroundWater = Fn<GroundWaterArgs, Node<"vec2">>(
  ([noiseAtlas, groundHeight, puddleAllowance]) => {
    const { uWetness, uPuddleLevel } = environment;
    const groundWater = vec2(0).toVar();
    const waterPresence = uWetness.add(uPuddleLevel);
    If(waterPresence.greaterThan(0), () => {
      const exposure = graphics.surfaceHeight.sampleSkyExposure(positionWorld);
      const wetness = uWetness.mul(exposure);
      const placementUv = positionWorld.xz.div(PUDDLE_PLACEMENT_IN_METERS);
      const detailUv = positionWorld.xz.div(PUDDLE_DETAIL_IN_METERS);
      const placementNoise = noiseAtlas.sample(placementUv);
      const detailNoise = noiseAtlas.sample(detailUv);
      const macro = placementNoise.dot(PUDDLE_NOISE_WEIGHTS);
      const detail = detailNoise.dot(PUDDLE_NOISE_WEIGHTS);
      const placement = mix(macro, detail, PUDDLE_DETAIL_SHARE);
      const groundDip = float(1).sub(groundHeight).mul(PUDDLE_GROUND_DIP);
      const slope = float(1).sub(normalWorldGeometry.y);
      const slopePenalty = slope.mul(PUDDLE_SLOPE_PENALTY);
      const hollow = placement.add(groundDip).sub(slopePenalty);
      const threshold = mix(
        EMPTY_PUDDLE_THRESHOLD,
        FULL_PUDDLE_THRESHOLD,
        uPuddleLevel,
      );
      const edgeStart = threshold.sub(PUDDLE_EDGE * 0.5);
      const edgeEnd = threshold.add(PUDDLE_EDGE * 0.5);
      const filled = smoothstep(edgeStart, edgeEnd, hollow);
      const fade = smoothstep(0, PUDDLE_FADE_LEVEL, uPuddleLevel);
      const puddle = filled.mul(fade).mul(puddleAllowance).mul(exposure);
      groundWater.assign(vec2(wetness, puddle));
    });
    return groundWater;
  },
);

type SnowCoverArgs = [noiseAtlas: TextureNode, snowAllowance: Node<"float">];

const computeSnowCover = Fn<SnowCoverArgs, Node<"float">>(
  ([noiseAtlas, snowAllowance]) => {
    const { uSnowCover } = environment;
    const snow = float(0).toVar();
    If(uSnowCover.greaterThan(0), () => {
      const exposure = graphics.surfaceHeight.sampleSkyExposure(positionWorld);
      const upFacing = smoothstep(
        SNOW_SLOPE_START,
        SNOW_SLOPE_FULL,
        normalWorldGeometry.y,
      );
      const patchUv = positionWorld.xz.div(SNOW_PATCH_IN_METERS);
      const patchNoise = noiseAtlas.sample(patchUv).g;
      const threshold = mix(
        EMPTY_SNOW_THRESHOLD,
        FULL_SNOW_THRESHOLD,
        uSnowCover,
      );
      const edge = threshold.add(SNOW_PATCH_EDGE);
      const patch = smoothstep(threshold, edge, patchNoise);
      const cover = patch.mul(upFacing).mul(exposure).mul(snowAllowance);
      snow.assign(cover);
    });
    return snow;
  },
);

type WaterReflectionArgs = [puddle: Node<"float">];

// rgb -> sky reflection, a -> sun glint
const computeWaterReflection = Fn<WaterReflectionArgs, Node<"vec4">>(
  ([puddle]) => {
    const reflection = vec4(0).toVar();
    If(puddle.greaterThan(0), () => {
      const rippleSlope = computeRainRippleSlope(
        positionWorld.xz,
        gameTime,
        environment.uRainRate,
      );
      const rippleX = rippleSlope.x.mul(puddle).negate();
      const rippleZ = rippleSlope.y.mul(puddle).negate();
      const waterNormal = vec3(rippleX, 1, rippleZ).normalize();
      const toCamera = cameraPosition.sub(positionWorld).normalize();
      const reflectedView = reflect(toCamera.negate(), waterNormal);
      const skyColor = graphics.sky.sampleSky(reflectedView).rgb;
      const facing = toCamera.dot(waterNormal).clamp();
      const grazing = float(1).sub(facing);
      const grazingSquared = grazing.mul(grazing);
      const grazingFifth = grazingSquared.mul(grazingSquared).mul(grazing);
      const fresnelRise = grazingFifth.mul(1 - WATER_REFLECTANCE_AT_NORMAL);
      const fresnel = fresnelRise.add(WATER_REFLECTANCE_AT_NORMAL);
      const reflectance = fresnel.mul(puddle);
      const towardSun = lighting.uDirectLightDirection.negate();
      const sunAlignment = reflectedView.dot(towardSun).max(0);
      const glint = sunAlignment
        .pow(PUDDLE_SHININESS)
        .mul(PUDDLE_GLINT)
        .mul(fresnel)
        .mul(puddle);
      reflection.assign(vec4(skyColor.mul(reflectance), glint));
    });
    return reflection;
  },
);

export class TerrainMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.createMaterial();
  }

  private createMaterial() {
    const worldUv = computeMapUvByPosition(positionWorld.xz);
    const mapUv = varying(worldUv);
    const terrainMapSample = texture(assets.resources.terrainMasks, mapUv);
    const grassDensity = terrainMapSample.r;
    const grassMask = terrainMapSample.g;
    const grassCover = smoothstep(0.05, 0.35, grassMask);
    const grassBlend = grassCover.mul(grassDensity);
    this.softShadowNode = grassBlend.mul(GRASS_GROUND_SOFTNESS);
    const waterMask = terrainMapSample.b;
    const waterDepth = positionWorld.y.negate();
    const waterDepthBlend = smoothstep(0, 8, waterDepth);
    const waterTint = vec3(0.35, 0.45, 0.55).mul(0.65);
    const causticsColor = computeCausticsColor(mapUv, waterDepth, waterMask);
    const shallowBoost = smoothstep(0, 1.5, waterDepth);
    const sandHighlight = vec3(1, 0.9, 0.7).mul(0.1).mul(shallowBoost);

    const { groundMaterials, terrainGround } = assets.resources;
    const groundWeights = texture(terrainGround, mapUv);
    const dirtUv = mapUv.mul(uniforms.uDirtUvScale);
    const gravelUv = mapUv.mul(uniforms.uGravelUvScale);
    const sandUv = mapUv.mul(uniforms.uSandUvScale);
    const mudUv = mapUv.mul(uniforms.uMudUvScale);
    // x -> normal x
    // y -> normal y
    // z -> ambient occlusion
    // w -> height
    const dirt = texture(groundMaterials, dirtUv).depth(DIRT_LAYER);
    const gravel = texture(groundMaterials, gravelUv).depth(GRAVEL_LAYER);
    const sand = texture(groundMaterials, sandUv).depth(SAND_LAYER);
    const mud = texture(groundMaterials, mudUv).depth(MUD_LAYER);

    const heights = vec4(dirt.a, gravel.a, sand.a, mud.a);
    const raises = groundWeights.mul(heights.add(1));
    const firstPairRaise = max(raises.x, raises.y);
    const secondPairRaise = max(raises.z, raises.w);
    const highestRaise = max(firstPairRaise, secondPairRaise);
    const blendFloor = highestRaise.sub(uniforms.uGroundBlendSoftness);
    const blendWeights = raises.sub(blendFloor).max(0);
    const allWeights = vec4(1);
    const blendTotal = blendWeights.dot(allWeights);
    const shares = blendWeights.div(blendTotal);

    const occlusions = vec4(dirt.b, gravel.b, sand.b, mud.b);
    const groundAo = shares.dot(occlusions);
    const dirtColor = uniforms.uDirtColor.mul(shares.x);
    const gravelColor = uniforms.uGravelColor.mul(shares.y);
    const sandColor = uniforms.uSandColor.mul(shares.z);
    const mudColor = uniforms.uMudColor.mul(shares.w);
    const groundAlbedo = dirtColor
      .add(gravelColor)
      .add(sandColor)
      .add(mudColor);
    const dryGroundColor = groundAlbedo.mul(groundAo);
    const groundHeight = shares.dot(heights);
    const porosity = shares.dot(GROUND_POROSITY);
    const dryMask = float(1).sub(waterMask);
    const bareShare = float(1).sub(grassBlend);
    const puddleAllowance = bareShare.mul(dryMask);
    const noiseAtlas = texture(assets.resources.noiseAtlas);
    const groundWater = computeGroundWater(
      noiseAtlas,
      groundHeight,
      puddleAllowance,
    );
    const snow = computeSnowCover(noiseAtlas, dryMask);
    const bareGround = float(1).sub(snow);
    const wetness = groundWater.x.mul(dryMask);
    const puddle = groundWater.y.mul(bareGround);
    const fullWetDarkening = mix(
      SEALED_WET_DARKENING,
      POROUS_WET_DARKENING,
      porosity,
    );
    const wetDarkening = mix(1, fullWetDarkening, wetness);
    const puddleDarkening = mix(1, PUDDLE_DARKENING, puddle);
    const waterDarkening = wetDarkening.mul(puddleDarkening);
    const groundColor = dryGroundColor.mul(waterDarkening);

    const dirtSlope = dirt.rg.mul(shares.x);
    const gravelSlope = gravel.rg.mul(shares.y);
    const sandSlope = sand.rg.mul(shares.z);
    const mudSlope = mud.rg.mul(shares.w);
    const packedSlope = dirtSlope.add(gravelSlope).add(sandSlope).add(mudSlope);
    const slope = packedSlope.mul(2).sub(1);
    const slopeLengthSquared = slope.dot(slope);
    const normalZ = float(1).sub(slopeLengthSquared).max(0).sqrt();
    const packedNormalZ = normalZ.mul(0.5).add(0.5);
    const groundNormal = vec3(packedSlope, packedNormalZ);

    const waterBaseColor = mix(groundColor, waterTint, waterDepthBlend).add(
      sandHighlight,
    );
    const waterColor = waterBaseColor.add(causticsColor);
    const surfaceColor = mix(groundColor, waterColor, waterMask);
    const landNormalScale = mix(
      uniforms.uBareNormalScale,
      uniforms.uGrassNormalScale,
      grassBlend,
    );
    const terrainNormalScale = mix(
      landNormalScale,
      uniforms.uWaterNormalScale,
      waterMask,
    );
    const puddleSmoothing = float(1).sub(puddle);
    const normalScale = terrainNormalScale.mul(puddleSmoothing).mul(bareGround);
    this.normalNode = normalMap(groundNormal, normalScale);
    this.aoNode = groundAo;
    const groundWeight = grassBlend.mul(dryMask);
    const ground = shadeGrassGround({
      albedo: vec3(1).mul(uniforms.uGrassGroundColor),
      normal: normalWorld,
      geometryNormal: normalWorldGeometry,
      worldPosition: positionWorld,
    });
    const surfaceWeight = float(1).sub(groundWeight);
    const bareColor = surfaceColor.mul(surfaceWeight);
    this.colorNode = mix(bareColor, SNOW_ALBEDO, snow);

    const waterReflection = computeWaterReflection(puddle);
    const puddleGlint = lighting.uDirectLightRadiance.mul(waterReflection.a);
    const wetGroundWeight = groundWeight.mul(wetDarkening).mul(bareGround);
    const grassGround = ground.element(GRASS_COLOR).mul(wetGroundWeight);
    const grassDirectSun = ground
      .element(GRASS_DIRECT_SUN)
      .mul(wetGroundWeight);
    const bareReflection = waterReflection.rgb.mul(bareGround);
    const bareGlint = puddleGlint.mul(bareGround);
    this.emissiveNode = grassGround.add(bareReflection).add(bareGlint);
    this.extraDirectSun = grassDirectSun.add(bareGlint);
  }
}
