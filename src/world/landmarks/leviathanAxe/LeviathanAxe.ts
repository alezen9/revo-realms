import type { Stage } from "../../../rendering/scene/Stage";
import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createLeviathanAxeColliders } from "./leviathanAxeCollider";
import { config } from "./leviathanAxeConfig";
import { debugLeviathanAxe } from "./leviathanAxeDebug";
import { LeviathanAxeMaterial } from "./LeviathanAxeMaterial";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type LeviathanAxeDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class LeviathanAxe {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    physicsWorld,
  }: LeviathanAxeDependencies) {
    const {
      leviathanAxeModel,
      leviathanAxeDiffuseEmissive,
      leviathanAxeNormal,
      leviathanAxeORM,
    } = assets.resources;
    const axe = assets.getMesh("leviathan-axe", leviathanAxeModel).clone(false);
    placeAtAnchor(assets, "leviathan-axe", [axe]);
    const material = new LeviathanAxeMaterial(
      graphics.atmosphere,
      leviathanAxeDiffuseEmissive,
      leviathanAxeNormal,
      leviathanAxeORM,
    );
    axe.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(axe);
    this.disposers.push(axe.removeFromParent.bind(axe));
    this.disposers.push(
      graphics.registerMesh(axe, { id: "leviathan-axe", ...shadowSettings }),
    );
    for (const collider of createLeviathanAxeColliders(physicsWorld, axe))
      this.disposers.push(
        physicsWorld.removeCollider.bind(physicsWorld, collider),
      );
    const folder = debugLeviathanAxe(graphics, debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
