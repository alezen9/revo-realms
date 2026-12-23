import { Color } from "three";
import {
  float,
  Fn,
  If,
  int,
  max,
  mix,
  normalMap,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import {
  computeGrassColor,
  GRASS_NOISE_TILE_IN_METERS,
  GRASS_STARTS_AT_MASK,
} from "../vegetation/grass/grassColor";

import { uGameTimeInSeconds } from "../../engine/loop/gameTime";
import { computeMapUvByPosition } from "./heightfield";
import { assets } from "../../engine/assets/Assets";
import { weatherSystem } from "../weather/WeatherSystem";

const DIRT_LAYER = int(0);
const GRAVEL_LAYER = int(1);
const SAND_LAYER = int(2);
const MUD_LAYER = int(3);
const WET_GROUND_DARKENING = 0.55;

export const terrainUniforms = {
  uGrassGroundTone: uniform(1.6),
  uDirtColor: uniform(new Color(0.89, 0.85, 0.75).convertSRGBToLinear()),
  uGravelColor: uniform(new Color(1, 1, 1).convertSRGBToLinear()),
  uSandColor: uniform(new Color(0.95, 0.87, 0.68).convertSRGBToLinear()),
  uMudColor: uniform(new Color(0.45, 0.38, 0.29).convertSRGBToLinear()),
  uDirtUvScale: uniform(42),
  uGravelUvScale: uniform(19),
  uSandUvScale: uniform(42),
  uMudUvScale: uniform(42),
  uGroundBlendSoftness: uniform(0.9),
  uGrassNormalScale: uniform(0.5),
  uBareNormalScale: uniform(1.5),
  uWaterNormalScale: uniform(0.35),
  uCausticsHighlightScale: uniform(0.4),
  uCausticsUv1Scale: uniform(31.53),
  uCausticsUv2Scale: uniform(58.71),
};

type CausticsArgs = [
  mapUv: Node<"vec2">,
  waterDepth: Node<"float">,
  waterMask: Node<"float">,
  noise: TextureNode,
];

const computeCausticsColor = Fn<CausticsArgs, Node<"vec3">>(
  ([mapUv, waterDepth, waterMask, noise]) => {
    const causticsColor = vec3(0).toVar();
    If(waterMask, () => {
      const causticsTime = uGameTimeInSeconds.mul(0.15);
      const causticsUv1 = mapUv
        .mul(terrainUniforms.uCausticsUv1Scale)
        .add(vec2(causticsTime, 0))
        .fract();
      const noiseA = noise.sample(causticsUv1).level(float(1)).a;
      const causticsUv2 = mapUv
        .mul(terrainUniforms.uCausticsUv2Scale)
        .add(vec2(0, causticsTime.negate()))
        .fract();
      const noiseB = noise.sample(causticsUv2).level(float(3)).a;
      const caustics = noiseA.add(noiseB);
      const causticsCubed = caustics.mul(caustics).mul(caustics);
      const depthFalloff = smoothstep(-1, 7.5, waterDepth);
      const depthFade = float(1).sub(depthFalloff);
      const adjustedCaustics = causticsCubed.mul(depthFade);
      const causticsHighlightColor = vec3(0.3, 0.4, 0.5).mul(
        terrainUniforms.uCausticsHighlightScale,
      );
      causticsColor.assign(causticsHighlightColor.mul(adjustedCaustics));
    });
    return causticsColor;
  },
);

export class TerrainMaterial extends RevoLambertMaterial {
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
    const grassCover = smoothstep(GRASS_STARTS_AT_MASK, 0.5, grassMask);
    const grassBlend = grassCover.mul(grassDensity);
    const waterMask = terrainMapSample.b;
    const waterDepth = positionWorld.y.negate();
    const waterDepthBlend = smoothstep(0, 8, waterDepth);
    const waterTint = vec3(0.35, 0.45, 0.55).mul(0.65);
    const causticsColor = computeCausticsColor(
      mapUv,
      waterDepth,
      waterMask,
      texture(assets.resources.noise),
    );
    const shallowBoost = smoothstep(0, 1.5, waterDepth);
    const sandHighlight = vec3(1, 0.9, 0.7).mul(0.1).mul(shallowBoost);

    const { groundMaterials, terrainGround } = assets.resources;
    const groundWeights = texture(terrainGround, mapUv);
    const dirtUv = mapUv.mul(terrainUniforms.uDirtUvScale);
    const gravelUv = mapUv.mul(terrainUniforms.uGravelUvScale);
    const sandUv = mapUv.mul(terrainUniforms.uSandUvScale);
    const mudUv = mapUv.mul(terrainUniforms.uMudUvScale);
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
    const blendFloor = highestRaise.sub(terrainUniforms.uGroundBlendSoftness);
    const blendWeights = raises.sub(blendFloor).max(0);
    const allWeights = vec4(1);
    const blendTotal = blendWeights.dot(allWeights);
    const shares = blendWeights.div(blendTotal);

    const occlusions = vec4(dirt.b, gravel.b, sand.b, mud.b);
    const groundAo = shares.dot(occlusions);
    const groundHeight = shares.dot(heights);
    const dirtColor = terrainUniforms.uDirtColor.mul(shares.x);
    const gravelColor = terrainUniforms.uGravelColor.mul(shares.y);
    const sandColor = terrainUniforms.uSandColor.mul(shares.z);
    const mudColor = terrainUniforms.uMudColor.mul(shares.w);
    const groundAlbedo = dirtColor
      .add(gravelColor)
      .add(sandColor)
      .add(mudColor);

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

    const waterBaseColor = mix(groundAlbedo, waterTint, waterDepthBlend).add(
      sandHighlight,
    );
    const waterColor = waterBaseColor.add(causticsColor);
    const noiseUv = positionWorld.xz.div(GRASS_NOISE_TILE_IN_METERS);
    const noise = texture(assets.resources.noise, noiseUv);
    const puddleDepth = weatherSystem
      .getPuddleDepth(noise, groundHeight)
      .sub(grassBlend)
      .sub(waterMask)
      .toVar();
    const dampness = weatherSystem.getPuddleDampness(puddleDepth);
    const wetness = weatherSystem.uWetness.max(dampness);
    const darkening = mix(1, WET_GROUND_DARKENING, wetness);
    const wetAlbedo = groundAlbedo.mul(darkening);
    const surfaceColor = mix(wetAlbedo, waterColor, waterMask);
    const landNormalScale = mix(
      terrainUniforms.uBareNormalScale,
      terrainUniforms.uGrassNormalScale,
      grassBlend,
    );
    const normalScale = mix(
      landNormalScale,
      terrainUniforms.uWaterNormalScale,
      waterMask,
    );
    const dryMask = float(1).sub(waterMask);
    const groundWeight = grassBlend.mul(dryMask);
    const grassGround = computeGrassColor(noise.g).mul(
      terrainUniforms.uGrassGroundTone,
    );
    const groundColor = mix(surfaceColor, grassGround, groundWeight);
    const puddleWater = weatherSystem.getPuddleWater(puddleDepth).toVar();
    const mirroredSky = puddleWater.rgb;
    const groundShare = puddleWater.a;
    const seenNormalScale = normalScale.mul(groundShare);
    this.normalNode = normalMap(groundNormal, seenNormalScale);
    this.aoNode = groundAo;
    this.colorNode = groundColor.mul(groundShare);
    this.emissiveNode = mirroredSky;
  }
}
