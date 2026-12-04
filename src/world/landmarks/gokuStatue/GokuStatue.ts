import type { Stage } from "../../../rendering/scene/Stage";
import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";

import { placeAtAnchor } from "../placeAtAnchor";
import { createGokuStatueCollider } from "./gokuStatueCollider";
import { config } from "./gokuStatueConfig";
import { debugGokuStatue } from "./gokuStatueDebug";
import { GokuStatueMaterial } from "./GokuStatueMaterial";

const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };

type GokuStatueDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class GokuStatue {
  private readonly disposers: VoidFunction[] = [];

  constructor({
    assets,
    graphics,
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
      graphics.atmosphere,
      concreteDiffuse,
      concreteNormal,
    );
    statue.material = material;
    this.disposers.push(material.dispose.bind(material));
    stage.mainScene.add(statue);
    this.disposers.push(statue.removeFromParent.bind(statue));
    this.disposers.push(
      graphics.registerMesh(statue, { id: "goku-statue", ...shadowSettings }),
    );
    const physicsCollider = createGokuStatueCollider(physicsWorld, collider);
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );
    const folder = debugGokuStatue(graphics, debugPanel, shadowSettings);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
