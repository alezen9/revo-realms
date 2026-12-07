import { BatchedMesh, Mesh } from "three/webgpu";

import { createInnerTerrainCollider } from "./innerTerrainCollider";
import type { TerrainMaterial } from "./TerrainMaterial";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";

export class InnerTerrain {
  constructor(terrainMaterial: TerrainMaterial) {
    const innerTerrain = this.createInnerTerrainMesh();
    innerTerrain.material = terrainMaterial;
    stage.mainScene.add(innerTerrain);
    createInnerTerrainCollider(assets.resources.heightfield.samples);
  }

  private createInnerTerrainMesh() {
    const terrain = assets.getObject("terrain", assets.resources.terrainModel);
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
