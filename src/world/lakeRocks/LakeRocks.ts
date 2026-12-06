import type { Stage } from "../../engine/render/Stage";
import type { Assets } from "../../engine/assets/Assets";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import type { Physics } from "../../engine/physics/Physics";
import type { FrogSpots } from "../FrogSpots";
import { InstancedMesh, Matrix4, Mesh, Vector3 } from "three";

import { createLakeRocksCollider } from "./lakeRocksCollider";
import { config } from "./lakeRocksConfig";
import { debugLakeRocks } from "./lakeRocksDebug";
import { LakeRocksMaterial } from "./LakeRocksMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import {
  shadowCasters,
  type ShadowCaster,
} from "../../engine/render/shadows/casters/ShadowCasters";

const { ROCKS } = config;
const shadowSettings = { depthBias: 0 };

type LakeRocksDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  frogSpots: FrogSpots;
};

export class LakeRocks {
  private readonly disposers: VoidFunction[] = [];

  private meshes: Mesh[] = [];

  private readonly assets: Assets;
  private readonly frogSpots: FrogSpots;

  constructor({
    assets,
    stage,
    debugPanel,
    physicsWorld,
    frogSpots,
  }: LakeRocksDependencies) {
    this.assets = assets;
    this.frogSpots = frogSpots;

    const { lakeRocksModel, lakeRocksPlacements } = assets.resources;
    const { buffer, byteOffset, byteLength } = lakeRocksPlacements;
    const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);
    const rockCount = matrices.length / 16;

    const material = new LakeRocksMaterial(
      atmosphere,
      assets.resources.lakeRocksDiffuse,
    );
    const matrix = new Matrix4();

    const { geometry: surfacingGeometry } = assets.getMesh(
      "lake-rock-surfacing",
      lakeRocksModel,
    );
    const surfacingRock = new Mesh(surfacingGeometry, material);
    surfacingRock.name = "lake-rock-surfacing";
    matrix
      .fromArray(matrices, 0)
      .decompose(
        surfacingRock.position,
        surfacingRock.quaternion,
        surfacingRock.scale,
      );
    surfacingRock.updateMatrixWorld();
    this.meshes.push(surfacingRock);

    const capacity = Math.ceil(rockCount / ROCKS.length);
    const sunkRocks: InstancedMesh[] = [];
    for (const name of ROCKS) {
      const { geometry } = assets.getMesh(name, lakeRocksModel);
      const mesh = new InstancedMesh(geometry, material, capacity);
      mesh.name = name;
      mesh.count = 0;
      sunkRocks.push(mesh);
    }

    for (let placementIndex = 1; placementIndex < rockCount; placementIndex++) {
      const mesh = sunkRocks[placementIndex % ROCKS.length];
      matrix.fromArray(matrices, placementIndex * 16);
      mesh.setMatrixAt(mesh.count, matrix);
      mesh.count++;
    }

    for (const mesh of sunkRocks) {
      const hasRocks = mesh.count > 0;
      if (!hasRocks) continue;
      this.meshes.push(mesh);
    }
    this.disposers.push(material.dispose.bind(material));
    const shadows: ShadowCaster[] = [];
    for (const mesh of this.meshes) {
      stage.mainScene.add(mesh);
      this.disposers.push(mesh.removeFromParent.bind(mesh));
      const shadow = shadowCasters.add(mesh, shadowSettings);
      this.disposers.push(shadow.remove);
      shadows.push(shadow);
      if (mesh instanceof InstancedMesh)
        this.disposers.push(mesh.dispose.bind(mesh));
    }

    const physicsCollider = createLakeRocksCollider(
      physicsWorld,
      surfacingRock,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    this.addFrogSpots();
    const folder = debugLakeRocks(debugPanel, shadows, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  private addFrogSpots() {
    const markers = this.assets.getObject(
      "frog-rock-spots",
      this.assets.resources.terrainModel,
    );
    markers.updateWorldMatrix(true, true);
    const frogSpot = new Vector3();
    for (const marker of markers.children) {
      marker.getWorldPosition(frogSpot);
      this.frogSpots.register(frogSpot);
    }
  }
}
