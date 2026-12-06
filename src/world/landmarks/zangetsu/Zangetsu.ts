import type { Stage } from "../../../engine/render/Stage";
import type { Assets } from "../../../engine/assets/Assets";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createSwordCollider } from "../createSwordCollider";
import { config } from "./zangetsuConfig";
import { debugZangetsu } from "./zangetsuDebug";
import { ZangetsuMaterial } from "./ZangetsuMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { vsmCasters } from "../../../engine/render/shadows/casters/VSMCasters";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type ZangetsuDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class Zangetsu {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    stage,
    debugPanel,
    physicsWorld,
  }: ZangetsuDependencies) {
    const { zangetsuModel, zangetsuDiffuse, zangetsuNormal, zangetsuARM } =
      assets.resources;
    const sword = assets.getMesh("zangetsu", zangetsuModel).clone(false);
    placeAtAnchor(assets, "zangetsu", [sword]);
    const material = new ZangetsuMaterial(
      atmosphere,
      zangetsuDiffuse,
      zangetsuNormal,
      zangetsuARM,
    );
    sword.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(sword);
    this.disposers.push(sword.removeFromParent.bind(sword));
    this.disposers.push(
      vsmCasters.registerMesh(sword, { id: "zangetsu", ...shadowSettings }),
    );
    const physicsCollider = createSwordCollider(
      physicsWorld,
      sword,
      config.BLADE,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugZangetsu(debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
