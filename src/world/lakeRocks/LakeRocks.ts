import type { Stage } from "../../engine/render/Stage";
import type { Assets } from "../../engine/assets/Assets";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import type { Physics } from "../../engine/physics/Physics";
import type { FrogSpots } from "../FrogSpots";
import { Matrix4, Mesh, Vector3 } from "three";

import { createLakeRocksCollider } from "./lakeRocksCollider";
import { debugLakeRocks } from "./lakeRocksDebug";
import { LakeRocksMaterial } from "./LakeRocksMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";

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
    const { buffer, byteOffset } = lakeRocksPlacements;
    const surfacingPlacement = new Float32Array(buffer, byteOffset, 16);

    const material = new LakeRocksMaterial(
      atmosphere,
      assets.resources.lakeRocksDiffuse,
    );
    this.disposers.push(material.dispose.bind(material));

    const { geometry } = assets.getMesh("lake-rocks", lakeRocksModel);
    const rocks = new Mesh(geometry, material);
    rocks.name = "lake-rocks";
    stage.mainScene.add(rocks);
    this.disposers.push(rocks.removeFromParent.bind(rocks));
    const shadow = shadowCasters.add(rocks, shadowSettings);
    this.disposers.push(shadow.remove);

    const { geometry: surfacingGeometry } = assets.getMesh(
      "lake-rock-surfacing",
      lakeRocksModel,
    );
    const surfacingRock = new Mesh(surfacingGeometry);
    new Matrix4()
      .fromArray(surfacingPlacement)
      .decompose(
        surfacingRock.position,
        surfacingRock.quaternion,
        surfacingRock.scale,
      );

    const physicsCollider = createLakeRocksCollider(
      physicsWorld,
      surfacingRock,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    this.addFrogSpots();
    const folder = debugLakeRocks(debugPanel, [shadow], shadowSettings);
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
