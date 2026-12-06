import type { Assets } from "../../engine/assets/Assets";
import type { Stage } from "../../engine/render/Stage";
import type { Physics } from "../../engine/physics/Physics";
import { BatchedMesh, Mesh } from "three/webgpu";

import { createInnerTerrainCollider } from "./innerTerrainCollider";
import type { TerrainMaterial } from "./TerrainMaterial";

export class InnerTerrain {
  constructor(
    private readonly assets: Assets,
    stage: Stage,
    physicsWorld: Physics,
    terrainMaterial: TerrainMaterial,
  ) {
    const innerTerrain = this.createInnerTerrainMesh();
    innerTerrain.material = terrainMaterial;
    stage.mainScene.add(innerTerrain);
    createInnerTerrainCollider(
      physicsWorld,
      assets.resources.heightfield.samples,
    );
  }

  private createInnerTerrainMesh() {
    const terrain = this.assets.getObject(
      "terrain",
      this.assets.resources.terrainModel,
    );
    terrain.updateMatrixWorld(true);

    const tiles: Mesh[] = [];
    let vertexCount = 0;
    let indexCount = 0;
    for (const tile of terrain.children) {
      if (!(tile instanceof Mesh))
        throw new Error(`Terrain tile "${tile.name}" is not a mesh`);
      const { index, attributes } = tile.geometry;
      if (!index) throw new Error(`Terrain tile "${tile.name}" has no index`);
      tiles.push(tile);
      vertexCount += attributes.position.count;
      indexCount += index.count;
    }

    const innerTerrain = new BatchedMesh(tiles.length, vertexCount, indexCount);
    innerTerrain.name = "terrain";
    innerTerrain.perObjectFrustumCulled = true;
    innerTerrain.sortObjects = false;
    for (const tile of tiles) {
      const geometryId = innerTerrain.addGeometry(tile.geometry);
      const instanceId = innerTerrain.addInstance(geometryId);
      innerTerrain.setMatrixAt(instanceId, tile.matrixWorld);
    }
    innerTerrain.computeBoundingSphere();
    return innerTerrain;
  }
}
