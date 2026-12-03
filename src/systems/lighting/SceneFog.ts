import { Color, FogExp2, Scene } from "three";
import { densityFogFactor, Fn, reference } from "three/tsl";
import type { Node } from "three/webgpu";
import type { DebugFolder } from "../debug/DebugPanel";
import { srgbColorTarget } from "../debug/tweakpaneColor";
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
    return sun.mul(densityFogFactor(density).oneMinus());
  },
);

export class SceneFog {
  private readonly fog = new FogExp2(0, 0.007);
  private readonly tint = new Color(0xffffff);
  private readonly stateColor = new Color();
  private readonly stage: Stage;
  isEnabled = true;

  constructor(stage: Stage, debug: DebugFolder, eventBus: EventBus) {
    this.stage = stage;
    this.syncVisibility();
    eventBus.on("engine-camera-change", this.syncVisibility);

    debug
      .addBinding(this, "isEnabled", { label: "Enabled" })
      .on("change", this.syncVisibility);
    debug.addBinding(this.fog, "density", {
      label: "Density",
      min: 0,
      max: 0.025,
      step: 0.0001,
    });
    debug
      .addBinding(srgbColorTarget(this.tint), "value", {
        label: "Tint",
        view: "color",
        color: { type: "float" },
      })
      .on("change", this.syncColor);
  }

  applyColor(color: Color) {
    this.stateColor.copy(color);
    this.syncColor();
  }

  private syncColor = () => {
    this.fog.color.copy(this.stateColor).multiply(this.tint);
  };

  private syncVisibility = () => {
    const { mainScene, renderCamera, playerCamera } = this.stage;
    mainScene.fog =
      this.isEnabled && renderCamera === playerCamera ? this.fog : null;
  };
}
