import type { Stage } from "../../../rendering/scene/Stage";
import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createSwordCollider } from "../createSwordCollider";
import { config } from "./yoruConfig";
import { debugYoru } from "./yoruDebug";
import { YoruMaterial } from "./YoruMaterial";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type YoruDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class Yoru {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    physicsWorld,
  }: YoruDependencies) {
    const { yoruModel, yoruDiffuse, yoruNormal, yoruARM } = assets.resources;
    const sword = assets.getMesh("yoru", yoruModel).clone(false);
    placeAtAnchor(assets, "yoru", [sword]);
    const material = new YoruMaterial(
      graphics.atmosphere,
      yoruDiffuse,
      yoruNormal,
      yoruARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    this.disposers.push(
      graphics.registerMesh(sword, { id: "yoru", ...shadowSettings }),
    );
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
    const folder = debugYoru(graphics, debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
