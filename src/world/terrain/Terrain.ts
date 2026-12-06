import type { Assets } from "../../engine/assets/Assets";
import type { Stage } from "../../engine/render/Stage";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import type { Physics } from "../../engine/physics/Physics";
import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import type { Vector3 } from "three";
import { InnerTerrain } from "./InnerTerrain";
import { OuterTerrain } from "./OuterTerrain";
import { debugTerrain } from "./terrainDebug";
import { TerrainMaterial } from "./TerrainMaterial";

import type { GrassLighting } from "../vegetation/grass/material/shading";

type TerrainDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  atmosphere: Atmosphere;
};

export class Terrain {
  private outerTerrain: OuterTerrain;

  constructor(
    {
      assets,
      stage,
      debugPanel,
      physicsWorld,
      atmosphere,
    }: TerrainDependencies,
    lighting: GrassLighting,
  ) {
    const terrainMaterial = new TerrainMaterial(assets, atmosphere, lighting);
    debugTerrain(debugPanel);
    new InnerTerrain(assets, stage, physicsWorld, terrainMaterial);
    this.outerTerrain = new OuterTerrain(
      assets,
      stage,
      physicsWorld,
      terrainMaterial,
    );
  }

  beforePhysics(playerPosition: Vector3) {
    this.outerTerrain.beforePhysics(playerPosition);
  }

  update(playerPosition: Vector3) {
    this.outerTerrain.update(playerPosition);
  }
}
