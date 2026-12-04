import type { Stage } from "../../../rendering/scene/Stage";
import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createDragonSlayerSwordCollider } from "./dragonSlayerSwordCollider";
import { config } from "./dragonSlayerSwordConfig";
import { debugDragonSlayerSword } from "./dragonSlayerSwordDebug";
import { DragonSlayerSwordMaterial } from "./DragonSlayerSwordMaterial";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type DragonSlayerSwordDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class DragonSlayerSword {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    graphics,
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
      graphics.atmosphere,
      dragonSlayerSwordDiffuse,
      dragonSlayerSwordNormal,
      dragonSlayerSwordARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    this.disposers.push(
      graphics.registerMesh(sword, { id: "dragon-slayer", ...shadowSettings }),
    );
    const physicsCollider = createDragonSlayerSwordCollider(
      physicsWorld,
      sword,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugDragonSlayerSword(graphics, debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
