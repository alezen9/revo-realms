import type { Assets } from "../../engine/assets/Assets";
import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import {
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
  smoothstep,
  texture,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import {
  GRASS_COLOR,
  GRASS_DIRECT_SUN,
  type GrassLighting,
} from "../vegetation/grass/material/shading";

import { gameTime } from "../../engine/loop/gameTime";
import { computeMapUvByPosition } from "../environment/terrain";
import { config, uniforms } from "./terrainConfig";

const { GRASS_GROUND_SOFTNESS } = config;
const DIRT_LAYER = int(0);
const GRAVEL_LAYER = int(1);
const SAND_LAYER = int(2);
const MUD_LAYER = int(3);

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
      const causticsTime = gameTime.mul(0.15);
      const causticsUv1 = mapUv
        .mul(uniforms.uCausticsUv1Scale)
        .add(vec2(causticsTime, 0))
        .fract();
      const noiseA = noise.sample(causticsUv1).level(float(1)).a;
      const causticsUv2 = mapUv
        .mul(uniforms.uCausticsUv2Scale)
        .add(vec2(0, causticsTime.negate()))
        .fract();
      const noiseB = noise.sample(causticsUv2).level(float(3)).a;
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

export class TerrainMaterial extends RevoLambertMaterial {
  constructor(
    private readonly assets: Assets,
    atmosphere: Atmosphere,
    lighting: GrassLighting,
  ) {
    super(atmosphere);
    this.createMaterial(lighting);
  }

  private createMaterial(lighting: GrassLighting) {
    const worldUv = computeMapUvByPosition(positionWorld.xz);
    const mapUv = varying(worldUv);
    const terrainMapSample = texture(this.assets.resources.terrainMasks, mapUv);
    const grassDensity = terrainMapSample.r;
    const grassMask = terrainMapSample.g;
    const grassCover = smoothstep(0.05, 0.35, grassMask);
    const grassBlend = grassCover.mul(grassDensity);
    this.softShadowNode = grassBlend.mul(GRASS_GROUND_SOFTNESS);
    const waterMask = terrainMapSample.b;
    const waterDepth = positionWorld.y.negate();
    const waterDepthBlend = smoothstep(0, 8, waterDepth);
    const waterTint = vec3(0.35, 0.45, 0.55).mul(0.65);
    const causticsColor = computeCausticsColor(
      mapUv,
      waterDepth,
      waterMask,
      texture(this.assets.resources.noiseAtlas),
    );
    const shallowBoost = smoothstep(0, 1.5, waterDepth);
    const sandHighlight = vec3(1, 0.9, 0.7).mul(0.1).mul(shallowBoost);

    const { groundMaterials, terrainGround } = this.assets.resources;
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
    const surfaceColor = mix(groundAlbedo, waterColor, waterMask);
    const landNormalScale = mix(
      uniforms.uBareNormalScale,
      uniforms.uGrassNormalScale,
      grassBlend,
    );
    const normalScale = mix(
      landNormalScale,
      uniforms.uWaterNormalScale,
      waterMask,
    );
    this.normalNode = normalMap(groundNormal, normalScale);
    this.aoNode = groundAo;
    const dryMask = float(1).sub(waterMask);
    const groundWeight = grassBlend.mul(dryMask);
    const ground = lighting.shadeGround({
      albedo: vec3(1).mul(uniforms.uGrassGroundColor),
      normal: normalWorld,
      geometryNormal: normalWorldGeometry,
      worldPosition: positionWorld,
    });
    const surfaceWeight = float(1).sub(groundWeight);
    this.colorNode = surfaceColor.mul(surfaceWeight);

    this.emissiveNode = ground.element(GRASS_COLOR).mul(groundWeight);
    this.extraDirectSunNode = ground
      .element(GRASS_DIRECT_SUN)
      .mul(groundWeight);
  }
}
