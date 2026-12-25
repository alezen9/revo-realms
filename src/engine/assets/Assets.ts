import {
  AnimationClip,
  Data3DTexture,
  LinearFilter,
  Mesh,
  NoColorSpace,
  RepeatWrapping,
  Texture,
  TextureLoader,
} from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import {
  DRACOLoader,
  DRACO_GLTF_CONFIG,
} from "three/addons/loaders/DRACOLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import {
  manifest,
  type ResourceRaw,
  type ResourceType,
  type ExternalResources,
  type ResourceName,
} from "./manifest";
import { eventBus } from "../events/EventBus";
import { renderDevice } from "../render/RenderDevice";

type LoadedResource = ResourceType[keyof ResourceType];

const MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = 250;

const hasResources = (
  resources: Partial<Record<ResourceName, LoadedResource>>,
): resources is ExternalResources =>
  manifest.every(({ name }) => name in resources);

export class Assets {
  constructor(readonly resources: ExternalResources) {}

  getObject(name: string, model: GLTF) {
    const object = model.scene.getObjectByName(name);
    if (!object)
      // eslint-disable-next-line no-restricted-syntax
      throw new Error(`Model has no object named "${name}"`);
    return object;
  }

  getMesh(name: string, model: GLTF): Mesh {
    const object = this.getObject(name, model);
    if (!(object instanceof Mesh))
      // eslint-disable-next-line no-restricted-syntax
      throw new Error(`Model object "${name}" is not a mesh`);
    return object;
  }

  getClip(name: string, model: GLTF) {
    const clip = AnimationClip.findByName(model.animations, name);
    if (!clip)
      // eslint-disable-next-line no-restricted-syntax
      throw new Error(`Model has no animation named "${name}"`);
    return clip;
  }
}

class AssetLoader {
  private textureLoader = new TextureLoader();
  private dracoLoader = new DRACOLoader();
  private gltfLoader = new GLTFLoader();
  private ktx2Loader = new KTX2Loader();

  constructor() {
    this.dracoLoader.setDecoderPath(DRACO_GLTF_CONFIG);
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  async load() {
    this.ktx2Loader.detectSupport(renderDevice.renderer);
    const resources: Partial<Record<ResourceName, LoadedResource>> = {};
    let loadedCount = 0;
    await Promise.all(
      manifest.map(async (resource) => {
        resources[resource.name] = await this.loadWithRetries(resource);
        const progress = Math.ceil((++loadedCount / manifest.length) * 100);
        eventBus.emit("engine-loading-resources-progress", progress);
      }),
    );

    if (!hasResources(resources))
      return Promise.reject(
        new Error("Asset manifest did not load completely"),
      );
    return new Assets(resources);
  }

  private loadResource = async (resource: ResourceRaw) => {
    switch (resource.type) {
      case "texture":
      case "ktx2": {
        const loader =
          resource.type === "ktx2" ? this.ktx2Loader : this.textureLoader;
        const texture = await loader.loadAsync(resource.url);
        texture.name = resource.name;
        texture.flipY = resource.flipY ?? false;
        texture.colorSpace = resource.colorSpace ?? NoColorSpace;
        texture.anisotropy = resource.anisotropy ?? Texture.DEFAULT_ANISOTROPY;
        texture.minFilter = resource.minFilter ?? texture.minFilter;
        texture.magFilter = resource.magFilter ?? texture.magFilter;
        texture.generateMipmaps =
          resource.generateMipmaps ?? texture.generateMipmaps;
        if (resource.wrap) texture.wrapS = texture.wrapT = RepeatWrapping;
        return texture;
      }
      case "volume": {
        const texture = await this.ktx2Loader.loadAsync(resource.url);
        if (!(texture instanceof Data3DTexture))
          // eslint-disable-next-line no-restricted-syntax
          throw new Error(`${resource.name} is not a 3D texture`);
        texture.name = resource.name;
        texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
        texture.minFilter = texture.magFilter = LinearFilter;
        texture.generateMipmaps = false;
        texture.needsUpdate = true;
        return texture;
      }
      case "gltf":
        return this.gltfLoader.loadAsync(resource.url);
      case "binary": {
        const response = await fetch(resource.url);
        if (!response.ok)
          // eslint-disable-next-line no-restricted-syntax
          throw new Error(`${resource.url} responded ${response.status}`);
        const buffer = await response.arrayBuffer();
        return new Uint8Array(buffer);
      }
    }
  };

  private async loadWithRetries(resource: ResourceRaw) {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      const loaded = await this.loadResource(resource).catch(() => undefined);
      if (loaded) return loaded;
      const nominalBackoffMs = RETRY_BACKOFF_MS * 2 ** (attempt - 1);
      const jitteredBackoffMs = nominalBackoffMs * (0.5 + Math.random());
      await new Promise((resolve) => setTimeout(resolve, jitteredBackoffMs));
    }
    return this.loadResource(resource);
  }
}

const assetLoader = new AssetLoader();
export const assets = await assetLoader.load();
