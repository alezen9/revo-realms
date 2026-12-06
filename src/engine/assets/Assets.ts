import {
  type BufferGeometry,
  Data3DTexture,
  LinearFilter,
  type Material,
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
import { decodeHeightfield } from "../../world/terrain/heightfield";
import { renderDevice } from "../render/RenderDevice";

type InternalResources = {
  heightfield: ReturnType<typeof decodeHeightfield>;
};

type LoadedResource = ResourceType[keyof ResourceType];

const MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = 250;

const hasResources = (
  resources: Partial<Record<ResourceName, LoadedResource>>,
): resources is ExternalResources =>
  manifest.every(({ name }) => name in resources);

const disposeResource = (resource: LoadedResource) => {
  if (resource instanceof Uint8Array) return;
  if (resource instanceof Texture) {
    resource.dispose();
    return;
  }

  const geometries = new Set<BufferGeometry>();
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  for (const scene of resource.scenes)
    scene.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      geometries.add(object.geometry);
      for (const material of [object.material].flat()) materials.add(material);
    });
  for (const material of materials) {
    for (const value of Object.values(material))
      if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const texture of textures) texture.dispose();
};

export class Assets {
  private textureLoader = new TextureLoader();
  private dracoLoader = new DRACOLoader();
  private gltfLoader = new GLTFLoader();
  private ktx2Loader = new KTX2Loader();
  private completeResources?: ExternalResources & InternalResources;
  private initialization?: Promise<void>;
  private isDisposed = false;

  constructor() {
    this.dracoLoader.setDecoderPath(DRACO_GLTF_CONFIG);
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
  }

  get resources() {
    if (!this.completeResources)
      throw new Error("Resources read before loading finished");
    return this.completeResources;
  }

  getObject(name: string, model: GLTF) {
    const object = model.scene.getObjectByName(name);
    if (!object) throw new Error(`Model has no object named "${name}"`);
    return object;
  }

  getMesh(name: string, model: GLTF): Mesh {
    const object = this.getObject(name, model);
    if (!(object instanceof Mesh))
      throw new Error(`Model object "${name}" is not a mesh`);
    return object;
  }

  private loadResource = async (resource: ResourceRaw) => {
    switch (resource.type) {
      case "texture":
      case "ktx2": {
        const loader =
          resource.type === "ktx2" ? this.ktx2Loader : this.textureLoader;
        const texture = await loader.loadAsync(resource.url);
        texture.name = resource.name;
        texture.flipY = resource.flipY ?? true;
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
          throw new Error(`${resource.url} responded ${response.status}`);
        const buffer = await response.arrayBuffer();
        return new Uint8Array(buffer);
      }
    }
  };

  private async loadWithRetries(resource: ResourceRaw) {
    const { name } = resource;
    for (let attempt = 0; ; attempt++) {
      if (attempt) {
        const nominalBackoffMs = RETRY_BACKOFF_MS * 2 ** (attempt - 1);
        const jitteredBackoffMs = nominalBackoffMs * (0.5 + Math.random());
        await new Promise((resolve) => setTimeout(resolve, jitteredBackoffMs));
      }
      try {
        return await this.loadResource(resource);
      } catch (error) {
        if (attempt === MAX_RETRIES)
          throw new Error(`Failed to load "${name}"`, { cause: error });
      }
    }
  }

  initAsync() {
    this.ktx2Loader.detectSupport(renderDevice.renderer);
    this.initialization ??= this.loadAll();
    return this.initialization;
  }

  private async loadAll() {
    const resources: Partial<Record<ResourceName, LoadedResource>> = {};
    let loadedCount = 0;
    const results = await Promise.allSettled(
      manifest.map(async (resource) => {
        resources[resource.name] = await this.loadWithRetries(resource);
        const progress = Math.ceil((++loadedCount / manifest.length) * 100);
        eventBus.emit("engine-loading-resources-progress", progress);
      }),
    );

    const failure = results.find((result) => result.status === "rejected");
    if (failure || this.isDisposed) {
      for (const resource of Object.values(resources))
        disposeResource(resource);
      if (failure) throw failure.reason;
      return;
    }

    if (!hasResources(resources))
      throw new Error("Loaded resources do not match the manifest");
    const heightfield = decodeHeightfield(resources.heightmapData);
    this.completeResources = { ...resources, heightfield };
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    if (this.completeResources) {
      const { heightfield, ...resources } = this.completeResources;
      this.completeResources = undefined;
      heightfield.texture.dispose();
      for (const resource of Object.values(resources))
        disposeResource(resource);
    }
    Promise.allSettled([this.initialization]).then(() => {
      this.ktx2Loader.dispose();
      this.dracoLoader.dispose();
    });
  }
}

export const assets = new Assets();
