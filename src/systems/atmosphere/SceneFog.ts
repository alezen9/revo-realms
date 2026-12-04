import { FogExp2, Scene, type Color } from "three";
import { densityFogFactor, float, Fn, reference } from "three/tsl";
import type { Node } from "three/webgpu";
import type { EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";

export const fogDirectSun = Fn<[sun: Node<"vec3">], Node<"vec3">>(
  ([sun], builder) => {
    const { material } = builder;
    if (
      !("fog" in material) ||
      !material.fog ||
      !("scene" in builder) ||
      !(builder.scene instanceof Scene)
    )
      return sun;
    const { fog } = builder.scene;
    if (!(fog instanceof FogExp2)) return sun;
    const density = reference("density", "float", fog);
    return sun.mul(float(1).sub(densityFogFactor(density)));
  },
);

export class SceneFog {
  private readonly fog = new FogExp2(0, 0.007);
  constructor(
    private readonly stage: Stage,
    eventBus: EventBus,
  ) {
    this.syncVisibility();
    eventBus.on("engine-camera-change", this.syncVisibility);
  }

  applyColor(color: Color) {
    this.fog.color.copy(color);
  }

  private syncVisibility = () => {
    const { mainScene, renderCamera, playerCamera } = this.stage;
    mainScene.fog = renderCamera === playerCamera ? this.fog : null;
  };
}
