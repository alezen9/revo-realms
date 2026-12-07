import type { FrogSpots } from "../FrogSpots";
import { Matrix4, Mesh, Vector3 } from "three";

import { createLakeRocksCollider } from "./lakeRocksCollider";
import { debugLakeRocks } from "./lakeRocksDebug";
import { LakeRocksMaterial } from "./LakeRocksMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { physics } from "../../engine/physics/Physics";

const shadowSettings = { depthBias: 0 };

export class LakeRocks {
  private readonly disposers: VoidFunction[] = [];

  private readonly frogSpots: FrogSpots;

  constructor(frogSpots: FrogSpots) {
    this.frogSpots = frogSpots;

    const { lakeRocksModel, lakeRocksPlacements } = assets.resources;
    const { buffer, byteOffset } = lakeRocksPlacements;
    const surfacingPlacement = new Float32Array(buffer, byteOffset, 16);

    const material = new LakeRocksMaterial(assets.resources.lakeRocksDiffuse);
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

    const physicsCollider = createLakeRocksCollider(surfacingRock);
    this.disposers.push(physics.removeCollider.bind(physics, physicsCollider));
    this.addFrogSpots();
    const folder = debugLakeRocks([shadow], shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  private addFrogSpots() {
    const markers = assets.getObject(
      "frog-rock-spots",
      assets.resources.terrainModel,
    );
    markers.updateWorldMatrix(true, true);
    const frogSpot = new Vector3();
    for (const marker of markers.children) {
      marker.getWorldPosition(frogSpot);
      this.frogSpots.register(frogSpot);
    }
  }
}
