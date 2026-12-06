import type { Stage } from "../../../engine/render/Stage";
import type { Assets } from "../../../engine/assets/Assets";
import type { DebugPanel } from "../../../engine/debug/DebugPanel";
import type { Physics } from "../../../engine/physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createGokuStatueCollider } from "./gokuStatueCollider";
import { config } from "./gokuStatueConfig";
import { debugGokuStatue } from "./gokuStatueDebug";
import { GokuStatueMaterial } from "./GokuStatueMaterial";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type GokuStatueDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class GokuStatue {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    stage,
    debugPanel,
    physicsWorld,
  }: GokuStatueDependencies) {
    const { gokuStatueModel, concreteDiffuse, concreteNormal } =
      assets.resources;
    const statue = assets.getMesh("goku-statue", gokuStatueModel).clone(false);
    const collider = assets
      .getMesh("goku-statue-collider", gokuStatueModel)
      .clone(false);
    placeAtAnchor(assets, "goku-statue", [statue, collider]);
    const material = new GokuStatueMaterial(
      atmosphere,
      concreteDiffuse,
      concreteNormal,
    );
    statue.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(statue);
    this.disposers.push(statue.removeFromParent.bind(statue));
    const shadow = shadowCasters.add(statue, shadowSettings);
    this.disposers.push(shadow.remove);
    const physicsCollider = createGokuStatueCollider(physicsWorld, collider);
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugGokuStatue(debugPanel, shadowSettings, shadow);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
