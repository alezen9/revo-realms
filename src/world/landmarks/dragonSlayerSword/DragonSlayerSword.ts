import type { Stage } from "../../../engine/render/Stage";
import type { Assets } from "../../../engine/assets/Assets";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createDragonSlayerSwordCollider } from "./dragonSlayerSwordCollider";
import { config } from "./dragonSlayerSwordConfig";
import { debugDragonSlayerSword } from "./dragonSlayerSwordDebug";
import { DragonSlayerSwordMaterial } from "./DragonSlayerSwordMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { vsmCasters } from "../../../engine/render/shadows/casters/VSMCasters";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type DragonSlayerSwordDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class DragonSlayerSword {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    stage,
    debugPanel,
    physicsWorld,
  }: DragonSlayerSwordDependencies) {
    const {
      dragonSlayerModel,
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    } = assets.resources;
    const sword = assets
      .getMesh("dragon-slayer", dragonSlayerModel)
      .clone(false);
    placeAtAnchor(assets, "dragon-slayer", [sword]);
    const material = new DragonSlayerSwordMaterial(
      atmosphere,
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    this.disposers.push(
      vsmCasters.registerMesh(sword, {
        id: "dragon-slayer",
        ...shadowSettings,
      }),
    );
    const physicsCollider = createDragonSlayerSwordCollider(
      physicsWorld,
      sword,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugDragonSlayerSword(debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
