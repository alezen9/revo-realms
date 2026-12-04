import { Color } from "three";
import { densityFogFactor, float, fog, uniform } from "three/tsl";
import type { EventBus } from "../../app/EventBus";
import type { Stage } from "../scene/Stage";

const PLAYER_FOG_DENSITY = 0.007;

export class SceneFog {
  private readonly color = uniform(new Color());
  private readonly density = uniform(0);
  private readonly factor = densityFogFactor(this.density);
  private readonly node = fog(this.color, this.factor);
  readonly transmittance = float(1).sub(this.factor);
  private readonly offCameraChange: VoidFunction;

  constructor(
    private readonly stage: Stage,
    eventBus: EventBus,
  ) {
    this.syncVisibility();
    this.offCameraChange = eventBus.on(
      "engine-camera-change",
      this.syncVisibility,
    );
  }

  applyColor(color: Color) {
    this.color.value.copy(color);
  }

  dispose() {
    this.offCameraChange();
    const { mainScene } = this.stage;
    if (mainScene.fogNode === this.node) mainScene.fogNode = null;
  }

  private syncVisibility = () => {
    const { mainScene, renderCamera, playerCamera } = this.stage;
    const isPlayerCamera = renderCamera === playerCamera;
    this.density.value = isPlayerCamera ? PLAYER_FOG_DENSITY : 0;
    mainScene.fogNode = isPlayerCamera ? this.node : null;
  };
}
