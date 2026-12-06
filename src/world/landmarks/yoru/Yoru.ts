import type { Stage } from "../../../engine/render/Stage";
import type { Assets } from "../../../engine/assets/Assets";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createSwordCollider } from "../createSwordCollider";
import { config } from "./yoruConfig";
import { debugYoru } from "./yoruDebug";
import { YoruMaterial } from "./YoruMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type YoruDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class Yoru {
  private readonly disposers: VoidFunction[] = [];

  constructor({ assets, stage, debugPanel, physicsWorld }: YoruDependencies) {
    const { yoruModel, yoruDiffuse, yoruNormal, yoruARM } = assets.resources;
    const sword = assets.getMesh("yoru", yoruModel).clone(false);
    placeAtAnchor(assets, "yoru", [sword]);
    const material = new YoruMaterial(
      atmosphere,
      yoruDiffuse,
      yoruNormal,
      yoruARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    const shadow = shadowCasters.add(sword, shadowSettings);
    this.disposers.push(shadow.remove);
    const bladeCollider = createSwordCollider(
      physicsWorld,
      sword,
      config.BLADE,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, bladeCollider),
    );
    const guardCollider = createSwordCollider(
      physicsWorld,
      sword,
      config.GUARD,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, guardCollider),
    );
    const folder = debugYoru(debugPanel, shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
