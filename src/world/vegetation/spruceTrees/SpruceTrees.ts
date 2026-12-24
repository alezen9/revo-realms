import { ColliderDesc, type Collider } from "@dimforge/rapier3d";
import {
  type BufferGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  MathUtils,
  Matrix4,
  type Mesh,
  Quaternion,
  Vector2,
  Vector3,
} from "three";
import {
  mix,
  normalMap,
  positionGeometry,
  positionLocal,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshBasicNodeMaterial, NodeMaterial } from "three/webgpu";
import { SpruceTreesCompute } from "./SpruceTreesCompute";
import { player } from "../../player/Player";
import { weatherSystem } from "../../weather/WeatherSystem";
import { uGameDeltaTimeInSeconds } from "../../../engine/time/gameTime";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../../engine/render/SurfaceHeight";
import { RevoLambertMaterial } from "../../../engine/render/materials/RevoLambertMaterial";
import { physics } from "../../../engine/physics/Physics";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { debugPanel } from "../../../engine/debug/DebugPanel";

const WIND_RESPONSE = 8;
const COLLIDER_TILE_METERS = 128;
const COLLIDER_RETAIN_METERS = 32;

const canopySway = {
  speed: 1.35,
  windSpeedup: 1.5,
};

const spruceUniforms = {
  uCanopyDiffuseScale: uniform(0.6),
  uCanopySwayPhase: uniform(0),
  uCanopyAmbientAmount: uniform(0.1),
  uCanopyGustAmount: uniform(0.4),
  uCanopyWind: uniform(new Vector2()),
  uBarkDiffuseScale: uniform(3.5),
  uBarkNormalScale: uniform(3),
  uBarkUvScale: uniform(3),
};

export class SpruceTrees {
  readonly colliders: SpruceTreeColliders;
  private compute: SpruceTreesCompute;

  constructor() {
    const { spruceModel, spruceShadowModel, sprucePlacements } =
      assets.resources;
    const canopy = assets.getMesh("spruce-canopy", spruceModel);
    const canopyProxy = assets.getMesh(
      "spruce-canopy-shadow",
      spruceShadowModel,
    );
    const barkProxy = assets.getMesh("spruce-bark-shadow", spruceShadowModel);
    const bark = assets.getMesh("spruce-bark", spruceModel);
    const collider = assets.getObject("spruce-capsule-collider", spruceModel);
    const { buffer, byteOffset, byteLength } = sprucePlacements;
    const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);

    this.compute = new SpruceTreesCompute(matrices, bark, canopy);
    computePass.add(this.compute);

    const barkMaterial = new SpruceTreesBarkMaterial();
    const canopyMaterial = new SpruceTreesCanopyMaterial();
    const barkMesh = this.createInstancedMesh(bark, barkMaterial, 0);
    const canopyMesh = this.createInstancedMesh(canopy, canopyMaterial, 1);
    stage.mainScene.add(barkMesh, canopyMesh);
    surfaceHeight.add(barkMesh);
    surfaceHeight.add(canopyMesh);

    const { placements } = this.compute;
    const positionNode = this.compute.shadowPosition();
    const barkShadowMesh = new InstancedMesh(
      barkProxy.geometry,
      new NodeMaterial(),
      0,
    );
    shadowCasters.add(barkShadowMesh, {
      instanceMatrix: placements,
      positionNode,
    });
    const canopyShadowMesh = this.createCanopyShadowMesh(canopyProxy);
    shadowCasters.add(canopyShadowMesh, {
      instanceMatrix: placements,
      positionNode,
    });

    this.colliders = new SpruceTreeColliders(collider.matrix, matrices);

    const casterView = this.createShadowCasterView(
      barkShadowMesh,
      canopyShadowMesh,
    );
    this.debug(casterView);
  }

  // draws the light facing proxies exactly as the shadow rasterizer places them
  private createShadowCasterView(
    barkShadowMesh: InstancedMesh,
    canopyShadowMesh: InstancedMesh<BufferGeometry, NodeMaterial>,
  ) {
    const { material: canopyShadowMaterial } = canopyShadowMesh;
    // the fill sits behind its own edges
    const fill = {
      side: DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    };
    const edges = { side: DoubleSide, wireframe: true };
    const barkFill = new MeshBasicNodeMaterial({ ...fill, color: 0xff8800 });
    const canopyFill = new MeshBasicNodeMaterial({ ...fill, color: 0xff00ff });
    canopyFill.opacityNode = canopyShadowMaterial.opacityNode;
    canopyFill.alphaTest = canopyShadowMaterial.alphaTest;
    const barkEdges = new MeshBasicNodeMaterial(edges);
    const canopyEdges = new MeshBasicNodeMaterial(edges);
    const { geometry: barkGeometry } = barkShadowMesh;
    const { geometry: canopyGeometry } = canopyShadowMesh;
    const view = new Group();
    view.add(
      this.createShadowCasterMesh(barkGeometry, barkFill),
      this.createShadowCasterMesh(barkGeometry, barkEdges),
      this.createShadowCasterMesh(canopyGeometry, canopyFill),
      this.createShadowCasterMesh(canopyGeometry, canopyEdges),
    );
    view.visible = false;
    stage.mainScene.add(view);
    return view;
  }

  private createShadowCasterMesh(
    geometry: BufferGeometry,
    material: MeshBasicNodeMaterial,
  ) {
    const { placements } = this.compute;
    material.positionNode = this.compute.shadowPosition();
    const mesh = new InstancedMesh(geometry, material, 0);
    mesh.instanceMatrix = placements;
    mesh.count = placements.count;
    mesh.frustumCulled = false;
    return mesh;
  }

  private createCanopyShadowMesh(proxy: Mesh) {
    const { geometry } = proxy;
    const { spruceCanopyShadowMask } = assets.resources;
    const shadowMaterial = new NodeMaterial();
    shadowMaterial.opacityNode = texture(spruceCanopyShadowMask, uv()).a;
    shadowMaterial.alphaTest = 0.5;
    return new InstancedMesh(geometry, shadowMaterial, 0);
  }

  private createInstancedMesh(
    part: Mesh,
    material: SpruceTreesBarkMaterial | SpruceTreesCanopyMaterial,
    draw: number,
  ) {
    const { geometry } = part;
    const mesh = new InstancedMesh(geometry, material, 0);
    mesh.instanceMatrix = this.compute.visibleMatrices;
    mesh.count = this.compute.visibleMatrices.count;
    mesh.frustumCulled = false;
    const drawArgumentsOffset = this.compute.getDrawArgumentsOffset(draw);
    geometry.setIndirect(
      this.compute.drawArgumentsAttribute,
      drawArgumentsOffset,
    );
    return mesh;
  }

  update = () => {
    const delta = uGameDeltaTimeInSeconds.value;
    const { value: canopyWind } = spruceUniforms.uCanopyWind;
    const { value: direction } = weatherSystem.uWindDirection;
    const { value: intensity } = weatherSystem.uWindStrength;
    const targetX = direction.x * intensity;
    const targetZ = direction.y * intensity;
    const windX = MathUtils.damp(canopyWind.x, targetX, WIND_RESPONSE, delta);
    const windZ = MathUtils.damp(canopyWind.y, targetZ, WIND_RESPONSE, delta);
    canopyWind.set(windX, windZ);

    const windSpeedup = 1 + intensity * canopySway.windSpeedup;
    spruceUniforms.uCanopySwayPhase.value +=
      canopySway.speed * windSpeedup * delta;
  };

  private debug(casterView: Group) {
    const folder = debugPanel.world.addFolder({
      title: "Spruce trees",
      expanded: false,
    });
    folder.addBinding(casterView, "visible", {
      label: "Show shadow casters",
    });
    const canopy = folder.addFolder({
      title: "Canopy",
    });
    canopy.addBinding(spruceUniforms.uCanopyDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
    canopy.addBinding(canopySway, "speed", {
      label: "Sway speed",
      min: 0,
    });
    canopy.addBinding(canopySway, "windSpeedup", {
      label: "Sway speedup in wind",
      min: 0,
    });
    canopy.addBinding(spruceUniforms.uCanopyAmbientAmount, "value", {
      label: "Ambient sway",
      min: 0,
    });
    canopy.addBinding(spruceUniforms.uCanopyGustAmount, "value", {
      label: "Wind push",
      min: 0,
    });

    const bark = folder.addFolder({
      title: "Bark",
    });
    bark.addBinding(spruceUniforms.uBarkUvScale, "value", {
      label: "UV scale",
      min: 0,
    });
    bark.addBinding(spruceUniforms.uBarkDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
    });
    bark.addBinding(spruceUniforms.uBarkNormalScale, "value", {
      label: "Normal scale",
      min: 0,
    });
  }
}

type ColliderTile = {
  minX: number;
  minZ: number;
  descriptors: ColliderDesc[];
  colliders: Collider[];
};

class SpruceTreeColliders {
  private readonly tiles = new Map<string, ColliderTile>();

  constructor(colliderMatrix: Matrix4, matrices: Float32Array) {
    const position = new Vector3();
    const quaternion = new Quaternion();
    const size = new Vector3();
    const matrix = new Matrix4();
    for (let offset = 0; offset < matrices.length; offset += 16) {
      matrix
        .fromArray(matrices, offset)
        .multiply(colliderMatrix)
        .decompose(position, quaternion, size);
      const { x, y, z } = position;
      const tileX = Math.floor(x / COLLIDER_TILE_METERS);
      const tileZ = Math.floor(z / COLLIDER_TILE_METERS);
      const key = `${tileX},${tileZ}`;
      let tile = this.tiles.get(key);
      if (!tile) {
        tile = {
          minX: tileX * COLLIDER_TILE_METERS,
          minZ: tileZ * COLLIDER_TILE_METERS,
          descriptors: [],
          colliders: [],
        };
        this.tiles.set(key, tile);
      }
      const radius = size.x / 2;
      tile.descriptors.push(
        ColliderDesc.capsule(size.y / 2 - radius, radius)
          .setTranslation(x, y, z)
          .setRotation(quaternion)
          .setRestitution(0.5),
      );
    }
  }

  update() {
    const { x, z } = player.physicsPosition;
    for (const tile of this.tiles.values()) {
      const { minX, minZ, colliders, descriptors } = tile;
      const isActive = colliders.length > 0;
      const reach =
        COLLIDER_TILE_METERS + (isActive ? COLLIDER_RETAIN_METERS : 0);
      const isNear =
        x >= minX - reach &&
        x <= minX + COLLIDER_TILE_METERS + reach &&
        z >= minZ - reach &&
        z <= minZ + COLLIDER_TILE_METERS + reach;
      if (isActive && !isNear) this.remove(tile);
      if (isActive || !isNear) continue;
      for (const descriptor of descriptors) {
        const collider = physics.addCollider(descriptor);
        colliders.push(collider);
      }
    }
  }

  private remove({ colliders }: ColliderTile) {
    for (const collider of colliders) physics.removeCollider(collider);
    colliders.length = 0;
  }
}

class SpruceTreesCanopyMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;

    const diffuse = texture(assets.resources.spruceCanopyDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(spruceUniforms.uCanopyDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;

    const distanceFromTrunk = positionGeometry.xz.length();
    const reach = smoothstep(0.65, 3, distanceFromTrunk);
    const canopyXZ = positionLocal.xz;
    const gust = weatherSystem.sampleGust(canopyXZ);
    const gustShare = mix(0.4, 1, gust);

    const waveOffset = canopyXZ.dot(vec2(0.11, 0.07));
    const phase = spruceUniforms.uCanopySwayPhase.sub(waveOffset);
    const verticalPhase = phase.mul(1.61).add(2);
    const crossPhase = phase.mul(1.23).add(1.4);
    const swingPhases = vec3(phase, verticalPhase, crossPhase);
    const swing = sin(swingPhases).mul(vec3(1, 0.48, 1));
    const ambientStrength = gustShare
      .mul(spruceUniforms.uCanopyAmbientAmount)
      .mul(weatherSystem.uBreeze);
    const ambientSway = swing.mul(ambientStrength);

    const { uCanopyWind } = spruceUniforms;
    const windPush = vec3(uCanopyWind.x, 0, uCanopyWind.y);
    const gustStrength = gustShare.mul(spruceUniforms.uCanopyGustAmount);
    const gustSway = windPush.mul(gustStrength);

    const sway = ambientSway.add(gustSway).mul(reach);
    this.positionNode = positionLocal.add(sway);
  }
}

class SpruceTreesBarkMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;
    const barkUv = uv().mul(spruceUniforms.uBarkUvScale);
    const diffuse = texture(assets.resources.spruceBarkDiffuse, barkUv);
    this.colorNode = diffuse.rgb.mul(spruceUniforms.uBarkDiffuseScale);

    const normal = texture(assets.resources.spruceBarkNormal, barkUv);
    this.normalNode = normalMap(normal, spruceUniforms.uBarkNormalScale);
  }
}
