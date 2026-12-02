import {
  CustomBlending,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Mesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  OrthographicCamera,
  PlaneGeometry,
  RedFormat,
  RenderTarget,
  RepeatWrapping,
  Scene,
  SrcAlphaFactor,
  UnsignedByteType,
  Vector3,
  ZeroFactor,
  type Texture,
  type Vector2,
} from "three";
import {
  attribute,
  float,
  mix,
  positionGeometry,
  select,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  DoubleSide,
  InstancedBufferGeometry,
  MeshBasicNodeMaterial,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
import type { Assets } from "../../assets/Assets";
import { config as atmosphereConfig } from "../../atmosphere/atmosphereConfig";
import type { DebugFolder } from "../../debug/DebugPanel";
import { gameTime } from "../../time/gameTime";
import type { Environment } from "../../world/Environment";

const RESOLUTION = 512;
const FIELD_SIZE_IN_METERS = 3072;
const HALF_FIELD_SIZE = FIELD_SIZE_IN_METERS / 2;
const MAX_CLOUDS = 1024;
const FORMING_SHARE = 0.25;
const LONGEST_STRETCH = 2.2;
const SHAPE_FILL_RATIO = 0.45;
const MAX_COVER_RATIO = 0.98;
const REFRESH_INTERVAL_SECONDS = 0.2;
const GROUND_RADIUS_IN_METERS =
  atmosphereConfig.GROUND_RADIUS_IN_KILOMETERS * 1000;

export const projectCloudLayer = (
  origin: Node<"vec3">,
  direction: Node<"vec3">,
  height: Node<"float">,
) => {
  const radius = origin.y.add(GROUND_RADIUS_IN_METERS);
  const heightAboveOrigin = height.sub(origin.y).max(0);
  const radiusSquaredDifference = heightAboveOrigin.mul(
    radius.mul(2).add(heightAboveOrigin),
  );
  const outward = radius.mul(direction.y.max(0));
  const intersection = outward.mul(outward).add(radiusSquaredDifference).sqrt();
  const denominator = select(
    heightAboveOrigin.equal(0),
    1,
    intersection.add(outward),
  );
  const distance = radiusSquaredDifference.div(denominator);
  return origin.xz.add(direction.xz.mul(distance));
};

export const sampleCloudCoverage = (
  coverage: Texture,
  cloudXZ: Node<"vec2">,
  travel: Node<"vec2">,
) => texture(coverage, cloudXZ.sub(travel).div(FIELD_SIZE_IN_METERS), 0).r;

type Cloud = {
  x: number;
  z: number;
  size: number;
  stretch: number;
  seedX: number;
  seedY: number;
};

type Card = { index: number; x: number; z: number; distanceSquared: number };

export class CloudShadowPass {
  readonly coverage = new RenderTarget(RESOLUTION, RESOLUTION, {
    type: UnsignedByteType,
    format: RedFormat,
    wrapS: RepeatWrapping,
    wrapT: RepeatWrapping,
    depthBuffer: false,
  });
  private renderer: WebGPURenderer;
  private environment: Environment;
  private noiseAtlas: Texture;
  private camera = new OrthographicCamera(
    -HALF_FIELD_SIZE,
    HALF_FIELD_SIZE,
    HALF_FIELD_SIZE,
    -HALF_FIELD_SIZE,
    0,
    20,
  );
  private scene = new Scene();
  private geometry = createCloudGeometry(MAX_CLOUDS * 4);
  private cardGeometry = createCloudGeometry(MAX_CLOUDS * 9);
  private clouds = createClouds();
  private cards: Card[] = [];
  private cloudSizes = { smallestInMeters: 120, largestInMeters: 380 };
  private uEvolution = uniform(0);
  private lastRenderTime = -Infinity;

  constructor(
    renderer: WebGPURenderer,
    environment: Environment,
    assets: Assets,
  ) {
    this.renderer = renderer;
    this.environment = environment;
    this.noiseAtlas = assets.resources.noiseAtlas;
    this.coverage.texture.name = "Low cloud coverage";
    renderer.initRenderTarget(this.coverage);
    const mesh = new Mesh(this.geometry, this.createShadowMaterial());
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.camera.position.set(HALF_FIELD_SIZE, 10, HALF_FIELD_SIZE);
    this.camera.rotation.set(-Math.PI / 2, 0, 0);
    this.camera.updateMatrixWorld();
  }

  sampleLightTransmission(
    worldPosition: Node<"vec3">,
    towardLight: Node<"vec3">,
  ) {
    const { uCloudHeight, uCloudTravel } = this.environment;
    const cloudXZ = projectCloudLayer(worldPosition, towardLight, uCloudHeight);
    const cover = sampleCloudCoverage(
      this.coverage.texture,
      cloudXZ,
      uCloudTravel,
    );
    return float(1).sub(
      cover.mul(float(worldPosition.y.lessThan(uCloudHeight))),
    );
  }

  render() {
    const now = gameTime.value;
    if (now - this.lastRenderTime < REFRESH_INTERVAL_SECONDS) return;
    this.lastRenderTime = now;
    this.uEvolution.value = now;
    const count = this.getCloudCount();
    let instance = 0;
    for (let index = 0; index < Math.ceil(count); index++) {
      const cloud = this.clouds[index];
      for (let tile = 0; tile < 4; tile++) {
        const x =
          cloud.x +
          (tile % 2) *
            (cloud.x < HALF_FIELD_SIZE ? 1 : -1) *
            FIELD_SIZE_IN_METERS;
        const z =
          cloud.z +
          Math.floor(tile / 2) *
            (cloud.z < HALF_FIELD_SIZE ? 1 : -1) *
            FIELD_SIZE_IN_METERS;
        this.writeCloud(this.geometry, instance++, index, count, x, z);
      }
    }
    updateCloudGeometry(this.geometry, instance);
    const { renderer } = this;
    const target = renderer.getRenderTarget();
    renderer.setRenderTarget(this.coverage);
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(target);
  }

  captureCards(camera: Vector3, travel: Vector2) {
    const count = this.getCloudCount();
    let instance = 0;
    for (let index = 0; index < Math.ceil(count); index++) {
      const cloud = this.clouds[index];
      const x = wrapCloud(cloud.x + travel.x - camera.x) + camera.x;
      const z = wrapCloud(cloud.z + travel.y - camera.z) + camera.z;
      const { smallestInMeters, largestInMeters } = this.cloudSizes;
      const presence = Math.min(
        (count - index) / Math.max(count * FORMING_SHARE, 1),
        1,
      );
      const size =
        (smallestInMeters + (largestInMeters - smallestInMeters) * cloud.size) *
        (0.5 + presence * 0.5);
      const y = this.environment.uCloudHeight.value + size * cloud.size * 0.3;
      for (let tileX = -1; tileX <= 1; tileX++) {
        for (let tileZ = -1; tileZ <= 1; tileZ++) {
          const cardX = x + tileX * FIELD_SIZE_IN_METERS;
          const cardZ = z + tileZ * FIELD_SIZE_IN_METERS;
          let card = this.cards[instance];
          if (!card) {
            card = { index, x: cardX, z: cardZ, distanceSquared: 0 };
            this.cards.push(card);
          }
          card.index = index;
          card.x = cardX;
          card.z = cardZ;
          card.distanceSquared =
            (cardX - camera.x) ** 2 +
            (cardZ - camera.z) ** 2 +
            (y - camera.y) ** 2;
          instance++;
        }
      }
    }
    this.cards.length = instance;
    this.cards.sort(compareCardDistance);
    for (let cardIndex = 0; cardIndex < instance; cardIndex++) {
      const card = this.cards[cardIndex];
      this.writeCloud(
        this.cardGeometry,
        cardIndex,
        card.index,
        count,
        card.x,
        card.z,
      );
    }
    updateCloudGeometry(this.cardGeometry, instance);
  }

  createCards(
    camera: Node<"vec3">,
    height: Node<"float">,
    evolution: Node<"float">,
  ) {
    const material = new MeshBasicNodeMaterial();
    material.name = "Cloud cards";
    material.transparent = true;
    material.blending = CustomBlending;
    material.blendSrc = SrcAlphaFactor;
    material.blendDst = OneMinusSrcAlphaFactor;
    // the sky target's alpha stores transmission, not opacity
    material.blendSrcAlpha = ZeroFactor;
    material.blendDstAlpha = OneMinusSrcAlphaFactor;
    material.depthTest = false;
    material.depthWrite = false;
    material.side = DoubleSide;
    const data = attribute("cloudData", "vec4");
    const shape = attribute("cloudShape", "vec4");
    const center = vec3(data.x, height.add(data.w.mul(shape.w)), data.y);
    const relative = center.sub(camera);
    const facing = relative.negate().normalize();
    const horizontal = relative.xz.length();
    const right = select(
      horizontal.lessThan(0.001),
      vec3(1, 0, 0),
      vec3(facing.z, 0, facing.x.negate()).normalize(),
    );
    const up = facing.cross(right).normalize();
    const offset = right
      .mul(positionGeometry.x.mul(data.z))
      .add(up.mul(positionGeometry.y.mul(data.w).mul(0.65)));

    material.positionNode = relative.add(offset).div(FIELD_SIZE_IN_METERS);

    const direction = relative.normalize().toVarying();
    const seed = shape.xy.toVarying();
    const density = sampleCloudDensity(this.noiseAtlas, uv(), seed, evolution);
    const opacity = float(1).sub(density.mul(-2.5).exp());
    const distance = relative.length().toVarying();
    const horizon = smoothstep(0.015, 0.08, direction.y);
    const farFade = float(1).sub(
      smoothstep(FIELD_SIZE_IN_METERS, FIELD_SIZE_IN_METERS * 1.4, distance),
    );
    material.opacityNode = opacity
      .mul(shape.z.toVarying())
      .mul(horizon)
      .mul(farFade);
    const mesh = new Mesh(this.cardGeometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    return { mesh, material, direction, density };
  }

  debugClouds(folder: DebugFolder) {
    const clouds = folder.addFolder({ title: "Clouds", expanded: false });
    clouds.addBinding(this.cloudSizes, "smallestInMeters", {
      label: "Smallest",
      min: 20,
      max: 500,
      step: 5,
    });
    clouds.addBinding(this.cloudSizes, "largestInMeters", {
      label: "Largest",
      min: 20,
      max: 500,
      step: 5,
    });
  }

  private getCloudCount() {
    const cover = Math.min(this.environment.cloudCover, MAX_COVER_RATIO);
    const { smallestInMeters: a, largestInMeters: b } = this.cloudSizes;
    const meanSquaredSize = (a * a + a * b + b * b) / 3;
    const meanArea =
      meanSquaredSize * ((1 + LONGEST_STRETCH) / 2) * SHAPE_FILL_RATIO;
    return Math.min(
      (-Math.log(1 - cover) * FIELD_SIZE_IN_METERS ** 2) / meanArea,
      MAX_CLOUDS,
    );
  }

  private writeCloud(
    geometry: InstancedBufferGeometry,
    instance: number,
    index: number,
    count: number,
    x: number,
    z: number,
  ) {
    const cloud = this.clouds[index];
    const presence = Math.min(
      (count - index) / Math.max(count * FORMING_SHARE, 1),
      1,
    );
    const { smallestInMeters, largestInMeters } = this.cloudSizes;
    const size =
      (smallestInMeters + (largestInMeters - smallestInMeters) * cloud.size) *
      (0.5 + presence * 0.5);
    geometry
      .getAttribute("cloudData")
      .setXYZW(instance, x, z, size * cloud.stretch, size);
    geometry
      .getAttribute("cloudShape")
      .setXYZW(instance, cloud.seedX, cloud.seedY, presence, cloud.size * 0.3);
  }

  private createShadowMaterial() {
    const material = new MeshBasicNodeMaterial();
    material.name = "Low cloud coverage";
    material.transparent = true;
    material.blending = CustomBlending;
    material.blendSrc = OneFactor;
    material.blendDst = OneMinusSrcColorFactor;
    material.blendDstAlpha = ZeroFactor;
    material.depthTest = false;
    material.depthWrite = false;
    material.side = DoubleSide;
    const data = attribute("cloudData", "vec4");
    const shape = attribute("cloudShape", "vec4");
    const xz = data.xy.add(positionGeometry.xy.mul(data.zw));

    material.positionNode = vec3(xz.x, 0, xz.y);

    const density = sampleCloudDensity(
      this.noiseAtlas,
      uv(),
      shape.xy.toVarying(),
      this.uEvolution,
    );
    material.colorNode = vec3(
      float(1).sub(density.mul(-2.5).exp()).mul(shape.z.toVarying()),
    );
    return material;
  }
}

const createCloudGeometry = (capacity: number) => {
  const quad = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(quad.index);
  geometry.setAttribute("position", quad.getAttribute("position"));
  geometry.setAttribute("uv", quad.getAttribute("uv"));
  geometry.setAttribute(
    "cloudData",
    new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
      DynamicDrawUsage,
    ),
  );
  geometry.setAttribute(
    "cloudShape",
    new InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
      DynamicDrawUsage,
    ),
  );
  geometry.instanceCount = 0;
  return geometry;
};

const updateCloudGeometry = (
  geometry: InstancedBufferGeometry,
  count: number,
) => {
  geometry.instanceCount = count;
  geometry.getAttribute("cloudData").needsUpdate = true;
  geometry.getAttribute("cloudShape").needsUpdate = true;
};

const randomCloudValue = (seed: number) => {
  let value = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
};

const createClouds = () => {
  const clouds: Cloud[] = [];
  for (let index = 0; index < MAX_CLOUDS; index++) {
    const seed = index * 6 + 1;
    clouds.push({
      x: randomCloudValue(seed) * FIELD_SIZE_IN_METERS,
      z: randomCloudValue(seed + 1) * FIELD_SIZE_IN_METERS,
      size: randomCloudValue(seed + 2),
      stretch: 1 + randomCloudValue(seed + 3) * (LONGEST_STRETCH - 1),
      seedX: randomCloudValue(seed + 4),
      seedY: randomCloudValue(seed + 5),
    });
  }
  return clouds;
};

const wrapCloud = (value: number) =>
  ((((value + HALF_FIELD_SIZE) % FIELD_SIZE_IN_METERS) + FIELD_SIZE_IN_METERS) %
    FIELD_SIZE_IN_METERS) -
  HALF_FIELD_SIZE;
const compareCardDistance = (a: Card, b: Card) =>
  b.distanceSquared - a.distanceSquared;

const sampleCloudDensity = (
  atlas: Texture,
  coordinates: Node<"vec2">,
  seed: Node<"vec2">,
  evolution: Node<"float">,
) => {
  const p = coordinates.mul(2).sub(1);
  const phase = evolution.mul(mix(0.0015, 0.004, seed.x));
  const drift = vec2(phase, phase.mul(-0.7));
  const broad = texture(
    atlas,
    coordinates.mul(vec2(0.65, 1.3)).add(seed).add(drift),
  );
  const distortion = broad.rg.sub(0.5).mul(0.3);
  const wisps = texture(
    atlas,
    coordinates.mul(vec2(1.3, 2.4)).add(seed).add(distortion).sub(drift),
  ).g;
  const density = smoothstep(0.42, 0.72, broad.g.mul(0.4).add(wisps.mul(0.6)));
  const edge = smoothstep(0, 0.65, float(1).sub(p.x.abs())).mul(
    smoothstep(0, 0.8, float(1).sub(p.y.abs())),
  );
  return density.mul(edge);
};
