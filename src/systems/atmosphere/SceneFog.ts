import { FogExp2, type Color } from "three";
import type { EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";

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
