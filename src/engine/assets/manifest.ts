import {
  CompressedTexture,
  Data3DTexture,
  LinearFilter,
  LinearMipmapLinearFilter,
  NearestFilter,
  SRGBColorSpace,
  Texture,
  type MagnificationTextureFilter,
  type MinificationTextureFilter,
} from "three";
import { type GLTF } from "three/addons/loaders/GLTFLoader.js";
import terrainModelUrl from "/models/terrain.glb?url";
import spruceModelUrl from "/models/spruce.glb?url";
import spruceShadowModelUrl from "/models/spruce-shadows.glb?url";
import sprucePlacementsUrl from "/models/spruce-placements.bin?url";
import leviathanAxeModelUrl from "/models/leviathan-axe.glb?url";
import dragonSlayerModelUrl from "/models/dragon-slayer.glb?url";
import yoruModelUrl from "/models/yoru.glb?url";
import zangetsuModelUrl from "/models/zangetsu.glb?url";
import gokuStatueModelUrl from "/models/goku-statue.glb?url";
import campfireModelUrl from "/models/campfire.glb?url";
import footballModelUrl from "/models/football.glb?url";
import clotheslinePostModelUrl from "/models/clothesline-post.glb?url";
import tarsModelUrl from "/models/tars.glb?url";
import koiModelUrl from "/models/koi.glb?url";
import koiLakeFieldUrl from "/models/koi-lake-field.bin?url";
import frogModelUrl from "/models/frog.glb?url";
import lakeRocksModelUrl from "/models/lake-rocks.glb?url";
import lakeRocksPlacementsUrl from "/models/lake-rocks-placements.bin?url";
import waterLilyModelUrl from "/models/water-lily.glb?url";
import reedsModelUrl from "/models/reeds.glb?url";
import reedsPlacementsUrl from "/models/reeds-placements.bin?url";
import seaweedModelUrl from "/models/seaweed.glb?url";
import seaweedPlacementsUrl from "/models/seaweed-placements.bin?url";
import expedition33FlagModelUrl from "/models/expedition-33-flag.glb?url";
import terrainMasksUrl from "/textures/new-world/terrain/terrain-masks.ktx2?url"; // r grass density, g grass, b water, a trees
import terrainFieldsUrl from "/textures/new-world/terrain/terrain-fields.ktx2?url"; // flower species: R white, G yellow, B lilac, A red
import waterMaskUrl from "/textures/new-world/terrain/water-mask.bin?url";
import heightmapDataUrl from "/textures/new-world/terrain/heightmap.bin?url";
import terrainGroundUrl from "/textures/new-world/terrain/terrain-ground.ktx2?url"; // r dirt, g gravel, b sand, a mud
import groundMaterialsUrl from "/textures/new-world/terrain/ground-materials.ktx2?url"; // layers dirt, gravel, sand, mud: RG normal, B ao, A height
import waterNormalVeinUrl from "/textures/new-world/terrain/water-normal-vein.ktx2?url";
import leviathanAxeDiffuseEmissionUrl from "/textures/new-world/leviathan-axe/leviathan-axe-diffuse-emission.ktx2?url";
import leviathanAxeNormalUrl from "/textures/new-world/leviathan-axe/leviathan-axe-normal.ktx2?url";
import leviathanAxeArmUrl from "/textures/new-world/leviathan-axe/leviathan-axe-arm.ktx2?url";
import dragonSlayerDiffuseUrl from "/textures/new-world/dragon-slayer/dragon-slayer-diffuse.ktx2?url";
import dragonSlayerNormalUrl from "/textures/new-world/dragon-slayer/dragon-slayer-normal.ktx2?url";
import dragonSlayerArmUrl from "/textures/new-world/dragon-slayer/dragon-slayer-arm.ktx2?url";
import dragonBallsModelUrl from "/models/dragon-balls.glb?url";
import yoruDiffuseUrl from "/textures/new-world/yoru/yoru-diffuse.ktx2?url";
import yoruNormalUrl from "/textures/new-world/yoru/yoru-normal.ktx2?url";
import yoruArmUrl from "/textures/new-world/yoru/yoru-arm.ktx2?url";
import zangetsuDiffuseUrl from "/textures/new-world/zangetsu/zangetsu-diffuse.ktx2?url";
import zangetsuNormalUrl from "/textures/new-world/zangetsu/zangetsu-normal.ktx2?url";
import zangetsuArmUrl from "/textures/new-world/zangetsu/zangetsu-arm.ktx2?url";
import gokuStatueConcreteDiffuseUrl from "/textures/new-world/goku-statue/goku-statue-concrete-diffuse.ktx2?url";
import gokuStatueConcreteNormalUrl from "/textures/new-world/goku-statue/goku-statue-concrete-normal.ktx2?url";
import expedition33FlagDiffuseUrl from "/textures/new-world/expedition-33-flag/expedition-33-flag-diffuse.ktx2?url";
import campfireDiffuseUrl from "/textures/new-world/campfire/campfire-diffuse.ktx2?url";
import campfireNormalRoughnessUrl from "/textures/new-world/campfire/campfire-normal-roughness.ktx2?url";
import fireSpritesUrl from "/textures/new-world/campfire/fire-sprites.ktx2?url";
import footballDiffuseUrl from "/textures/new-world/football/football-diffuse.ktx2?url";
import footballNormalUrl from "/textures/new-world/football/football-normal.ktx2?url";
import footballJerseysDiffuseUrl from "/textures/new-world/clothesline/football-jerseys-diffuse.ktx2?url"; // layers cristiano, ronaldinho, reus, messi, ronaldo
import footballJerseysNormalUrl from "/textures/new-world/clothesline/football-jerseys-normal.ktx2?url";
import clotheslinePostDiffuseUrl from "/textures/new-world/clothesline/clothesline-post-diffuse.ktx2?url";
import clotheslinePostNormalUrl from "/textures/new-world/clothesline/clothesline-post-normal.ktx2?url";
import tarsDiffuseUrl from "/textures/new-world/tars/tars-diffuse.ktx2?url";
import tarsNormalUrl from "/textures/new-world/tars/tars-normal.ktx2?url";
import tarsArmUrl from "/textures/new-world/tars/tars-arm.ktx2?url";
import tarsEmissiveUrl from "/textures/new-world/tars/tars-emissive.ktx2?url";
import koiDiffuseUrl from "/textures/new-world/koi/koi-diffuse.ktx2?url";
import frogDiffuseUrl from "/textures/new-world/frog/frog-diffuse.ktx2?url";
import frogNormalUrl from "/textures/new-world/frog/frog-normal.ktx2?url";
import edelweissUrl from "/textures/new-world/edelweiss/edelweiss-diffuse.ktx2?url";
import lakeRocksDiffuseUrl from "/textures/new-world/lake-rocks/lake-rocks-diffuse.ktx2?url";
import reedsDiffuseUrl from "/textures/new-world/reeds/reeds-diffuse.ktx2?url";
import seaweedDiffuseUrl from "/textures/new-world/seaweed/seaweed-diffuse.ktx2?url";
import waterLilyNormalUrl from "/textures/new-world/water-lily/water-lily-normal.ktx2?url";
import waterLilyDiffuseUrl from "/textures/new-world/water-lily/water-lily-diffuse.ktx2?url";
import spruceCanopyDiffuseUrl from "/textures/new-world/spruce/spruce-canopy-diffuse.ktx2?url";
import spruceCanopyShadowMaskUrl from "/textures/new-world/spruce/spruce-canopy-shadow-mask.png?url";
import spruceBarkDiffuseUrl from "/textures/new-world/spruce/spruce-bark-diffuse.ktx2?url";
import spruceBarkNormalUrl from "/textures/new-world/spruce/spruce-bark-normal.ktx2?url";
import butterflyDiffuseBaseUrl from "/textures/new-world/butterflies/butterfly-diffuse-base.ktx2?url";
import noiseUrl from "/textures/new-world/noise/noise.ktx2?url";
import volumeNoiseUrl from "/textures/new-world/noise/volume-noise.ktx2?url";
import starsUrl from "/textures/new-world/sky/stars.ktx2?url";

export type ResourceType = {
  texture: Texture;
  gltf: GLTF;
  ktx2: CompressedTexture;
  volume: Data3DTexture;
  binary: Uint8Array;
};

type TextureResourceRaw = {
  name: string;
  url: string;
  type: "texture";
  flipY?: boolean;
  colorSpace?: string;
  wrap?: boolean;
  anisotropy?: number;
  minFilter?: MinificationTextureFilter;
  magFilter?: MagnificationTextureFilter;
  generateMipmaps?: boolean;
};

type GLTFResourceRaw = {
  name: string;
  url: string;
  type: "gltf";
};

type CompressedTextureResourceRaw = Omit<TextureResourceRaw, "type"> & {
  type: "ktx2";
};

type VolumeResourceRaw = {
  name: string;
  url: string;
  type: "volume";
};

type BinaryResourceRaw = {
  name: string;
  url: string;
  type: "binary";
};

export type ResourceRaw =
  | TextureResourceRaw
  | GLTFResourceRaw
  | CompressedTextureResourceRaw
  | VolumeResourceRaw
  | BinaryResourceRaw;

export const manifest = [
  { name: "terrainModel", url: terrainModelUrl, type: "gltf" },
  { name: "spruceModel", url: spruceModelUrl, type: "gltf" },
  { name: "spruceShadowModel", url: spruceShadowModelUrl, type: "gltf" },
  { name: "leviathanAxeModel", url: leviathanAxeModelUrl, type: "gltf" },
  { name: "dragonSlayerModel", url: dragonSlayerModelUrl, type: "gltf" },
  { name: "dragonBallsModel", url: dragonBallsModelUrl, type: "gltf" },
  { name: "yoruModel", url: yoruModelUrl, type: "gltf" },
  { name: "zangetsuModel", url: zangetsuModelUrl, type: "gltf" },
  { name: "gokuStatueModel", url: gokuStatueModelUrl, type: "gltf" },
  { name: "campfireModel", url: campfireModelUrl, type: "gltf" },
  { name: "footballModel", url: footballModelUrl, type: "gltf" },
  { name: "clotheslinePostModel", url: clotheslinePostModelUrl, type: "gltf" },
  { name: "tarsModel", url: tarsModelUrl, type: "gltf" },
  { name: "koiModel", url: koiModelUrl, type: "gltf" },
  { name: "koiLakeField", url: koiLakeFieldUrl, type: "binary" },
  { name: "frogModel", url: frogModelUrl, type: "gltf" },
  { name: "lakeRocksModel", url: lakeRocksModelUrl, type: "gltf" },
  {
    name: "lakeRocksPlacements",
    url: lakeRocksPlacementsUrl,
    type: "binary",
  },
  { name: "waterLilyModel", url: waterLilyModelUrl, type: "gltf" },
  { name: "reedsModel", url: reedsModelUrl, type: "gltf" },
  { name: "reedsPlacements", url: reedsPlacementsUrl, type: "binary" },
  { name: "seaweedModel", url: seaweedModelUrl, type: "gltf" },
  { name: "seaweedPlacements", url: seaweedPlacementsUrl, type: "binary" },
  {
    name: "expedition33FlagModel",
    url: expedition33FlagModelUrl,
    type: "gltf",
  },
  { name: "sprucePlacements", url: sprucePlacementsUrl, type: "binary" },
  {
    name: "noise", // super_noise_low / super_perlin / grainy / cracks
    url: noiseUrl,
    type: "ktx2",
    wrap: true,
    minFilter: LinearMipmapLinearFilter,
    magFilter: LinearFilter,
  },
  {
    name: "volumeNoise", // perlin-worley billows / worley detail, 64^3 tileable
    url: volumeNoiseUrl,
    type: "volume",
  },
  {
    name: "stars",
    url: starsUrl,
    type: "ktx2",
    wrap: true,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  },

  {
    name: "terrainMasks",
    url: terrainMasksUrl,
    type: "ktx2",
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  },
  {
    name: "terrainFields",
    url: terrainFieldsUrl,
    type: "ktx2",
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  },
  {
    name: "waterMask",
    url: waterMaskUrl,
    type: "binary",
  },
  {
    name: "heightmapData",
    url: heightmapDataUrl,
    type: "binary",
  },
  {
    name: "groundMaterials",
    url: groundMaterialsUrl,
    type: "ktx2",
    wrap: true,
    anisotropy: 4,
  },
  {
    name: "terrainGround",
    url: terrainGroundUrl,
    type: "ktx2",
    minFilter: LinearFilter,
    magFilter: LinearFilter,
    generateMipmaps: false,
  },
  {
    name: "normVeinWater",
    url: waterNormalVeinUrl,
    type: "ktx2",
    wrap: true,
  },

  {
    name: "campfireDiffuse",
    url: campfireDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "campfireNormalRoughness",
    url: campfireNormalRoughnessUrl,
    type: "ktx2",
  },

  { name: "fireSprites", url: fireSpritesUrl, type: "ktx2" },

  {
    name: "leviathanAxeDiffuseEmissive",
    url: leviathanAxeDiffuseEmissionUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "leviathanAxeNormal",
    url: leviathanAxeNormalUrl,
    type: "ktx2",
  },
  {
    name: "leviathanAxeORM",
    url: leviathanAxeArmUrl,
    type: "ktx2",
  },

  {
    name: "dragonSlayerSwordDiffuse",
    url: dragonSlayerDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "dragonSlayerSwordNormal",
    url: dragonSlayerNormalUrl,
    type: "ktx2",
  },
  {
    name: "dragonSlayerSwordARM",
    url: dragonSlayerArmUrl,
    type: "ktx2",
  },

  {
    name: "yoruDiffuse",
    url: yoruDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "yoruNormal",
    url: yoruNormalUrl,
    type: "ktx2",
  },
  {
    name: "yoruARM",
    url: yoruArmUrl,
    type: "ktx2",
  },

  {
    name: "zangetsuDiffuse",
    url: zangetsuDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "zangetsuNormal",
    url: zangetsuNormalUrl,
    type: "ktx2",
  },
  {
    name: "zangetsuARM",
    url: zangetsuArmUrl,
    type: "ktx2",
  },

  {
    name: "concreteDiffuse",
    url: gokuStatueConcreteDiffuseUrl,
    type: "ktx2",
    wrap: true,
  },
  {
    name: "concreteNormal",
    url: gokuStatueConcreteNormalUrl,
    type: "ktx2",
    wrap: true,
  },

  {
    name: "expedition33FlagDiffuse",
    url: expedition33FlagDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },

  {
    name: "playerDiffuse",
    url: footballDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },

  {
    name: "playerNormal",
    url: footballNormalUrl,
    type: "ktx2",
  },

  {
    name: "footballJerseysDiffuse",
    url: footballJerseysDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "footballJerseysNormal",
    url: footballJerseysNormalUrl,
    type: "ktx2",
  },
  {
    name: "clotheslinePostDiffuse",
    url: clotheslinePostDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "clotheslinePostNormal",
    url: clotheslinePostNormalUrl,
    type: "ktx2",
  },

  {
    name: "tarsDiffuse",
    url: tarsDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  { name: "tarsNormal", url: tarsNormalUrl, type: "ktx2" },
  { name: "tarsARM", url: tarsArmUrl, type: "ktx2" },
  {
    name: "tarsEmissive",
    url: tarsEmissiveUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },

  {
    name: "spruceCanopyDiffuse",
    url: spruceCanopyDiffuseUrl,
    type: "ktx2",
    anisotropy: 4,
  },
  {
    name: "spruceCanopyShadowMask",
    url: spruceCanopyShadowMaskUrl,
    type: "texture",
    generateMipmaps: false,
    minFilter: NearestFilter,
    magFilter: NearestFilter,
  },
  {
    name: "spruceBarkDiffuse",
    url: spruceBarkDiffuseUrl,
    type: "ktx2",
    wrap: true,
    colorSpace: SRGBColorSpace,
  },
  {
    name: "spruceBarkNormal",
    url: spruceBarkNormalUrl,
    type: "ktx2",
    wrap: true,
  },

  {
    name: "butterflyDiffuseBase",
    url: butterflyDiffuseBaseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },

  {
    name: "lakeRocksDiffuse",
    url: lakeRocksDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
    wrap: true,
  },
  {
    name: "reedsDiffuse",
    url: reedsDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "seaweedDiffuse",
    url: seaweedDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "waterLilyNormal",
    url: waterLilyNormalUrl,
    type: "ktx2",
  },
  {
    name: "waterLilyDiffuse",
    url: waterLilyDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },

  {
    name: "koiDiffuse",
    url: koiDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "frogDiffuse",
    url: frogDiffuseUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
  {
    name: "frogNormal",
    url: frogNormalUrl,
    type: "ktx2",
  },

  {
    name: "edelweiss",
    url: edelweissUrl,
    type: "ktx2",
    colorSpace: SRGBColorSpace,
  },
] as const satisfies ResourceRaw[];

export type ExternalResources = {
  [R in (typeof manifest)[number] as R["name"]]: ResourceType[R["type"]];
};

export type ResourceName = keyof ExternalResources;
