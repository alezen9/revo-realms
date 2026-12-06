import type { Stage } from "../../../engine/render/Stage";
import type { Assets } from "../../../engine/assets/Assets";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createLeviathanAxeColliders } from "./leviathanAxeCollider";
import { config } from "./leviathanAxeConfig";
import { debugLeviathanAxe } from "./leviathanAxeDebug";
import { LeviathanAxeMaterial } from "./LeviathanAxeMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type LeviathanAxeDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class LeviathanAxe {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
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
      atmosphere,
      leviathanAxeDiffuseEmissive,
      leviathanAxeNormal,
      leviathanAxeORM,
    );
    axe.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(axe);
    this.disposers.push(axe.removeFromParent.bind(axe));
    const shadow = shadowCasters.add(axe, shadowSettings);
    this.disposers.push(shadow.remove);
    for (const collider of createLeviathanAxeColliders(physicsWorld, axe))
      this.disposers.push(
        physicsWorld.removeCollider.bind(physicsWorld, collider),
      );
    const folder = debugLeviathanAxe(debugPanel, shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
