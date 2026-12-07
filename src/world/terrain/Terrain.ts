import type { Vector3 } from "three";
import { InnerTerrain } from "./InnerTerrain";
import { OuterTerrain } from "./OuterTerrain";
import { debugTerrain } from "./terrainDebug";
import { TerrainMaterial } from "./TerrainMaterial";

import type { GrassLighting } from "../vegetation/grass/material/shading";

export class Terrain {
  private outerTerrain: OuterTerrain;

  constructor(lighting: GrassLighting) {
    const terrainMaterial = new TerrainMaterial(lighting);
    debugTerrain();
    new InnerTerrain(terrainMaterial);
    this.outerTerrain = new OuterTerrain(terrainMaterial);
  }

  beforePhysics(playerPosition: Vector3) {
    this.outerTerrain.beforePhysics(playerPosition);
  }

  update(playerPosition: Vector3) {
    this.outerTerrain.update(playerPosition);
  }
}
