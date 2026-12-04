import type { Stage } from "../../../rendering/scene/Stage";
import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createSwordCollider } from "../createSwordCollider";
import { config } from "./zangetsuConfig";
import { debugZangetsu } from "./zangetsuDebug";
import { ZangetsuMaterial } from "./ZangetsuMaterial";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type ZangetsuDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class Zangetsu {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    graphics,
    stage,
    debugPanel,
    physicsWorld,
  }: ZangetsuDependencies) {
    const { zangetsuModel, zangetsuDiffuse, zangetsuNormal, zangetsuARM } =
      assets.resources;
    const sword = assets.getMesh("zangetsu", zangetsuModel).clone(false);
    placeAtAnchor(assets, "zangetsu", [sword]);
    const material = new ZangetsuMaterial(
      graphics.atmosphere,
      zangetsuDiffuse,
      zangetsuNormal,
      zangetsuARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    this.disposers.push(
      graphics.registerMesh(sword, { id: "zangetsu", ...shadowSettings }),
    );
    const physicsCollider = createSwordCollider(
      physicsWorld,
      sword,
      config.BLADE,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugZangetsu(graphics, debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
