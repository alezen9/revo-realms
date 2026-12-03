import { Color, Vector2, Vector3, type Object3D } from "three";
import type { Node } from "three/webgpu";
import type { DebugPanel } from "../debug/DebugPanel";
import { srgbColorTarget } from "../debug/tweakpaneColor";
import type { EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";
import { SceneFog } from "./SceneFog";
import { SceneLights } from "./SceneLights";
import { createLightingState, sampleLighting } from "./lightingState";
import { createLightingUniforms } from "./lightingUniforms";

const DEFAULT_DIRECTION = new Vector3(10, 5, 10).normalize();

export class Lighting {
  private readonly stage: Stage;
  private readonly lights: SceneLights;
  private readonly fog: SceneFog;
  private readonly state = createLightingState();
  private readonly settings = {
    sunScale: 1,
    ambientScale: 1,
    sunTint: new Color(0xffffff),
    skyTint: new Color(0xffffff),
    groundTint: new Color(0xffffff),
    isBackgroundEnabled: false,
  };
  private skyBackground: Node | null = null;

  readonly sunDirection = new Vector3();
  readonly sunDirectionXZ = new Vector2();
  private readonly uniforms = createLightingUniforms(
    this.sunDirection,
    this.sunDirectionXZ,
  );
  readonly uSunDir = this.uniforms.uSunDir;
  readonly uSunDirXZ = this.uniforms.uSunDirXZ;
  readonly uSunColor = this.uniforms.uSunColor;
  readonly uSunIntensity = this.uniforms.uSunIntensity;
  readonly uSunRadiance = this.uniforms.uSunRadiance;
  readonly uHemiSkyColor = this.uniforms.uHemiSkyColor;
  readonly uHemiGroundColor = this.uniforms.uHemiGroundColor;
  readonly uHemiIntensity = this.uniforms.uHemiIntensity;

  constructor(stage: Stage, debugPanel: DebugPanel, eventBus: EventBus) {
    this.stage = stage;
    this.lights = new SceneLights(stage.mainScene);
    this.fog = new SceneFog(
      stage,
      debugPanel.lighting.addFolder({ title: "Fog", expanded: false }),
      eventBus,
    );
    this.applyAtmosphere(DEFAULT_DIRECTION);
    eventBus.on("engine-render-update", this.syncDirection);
    this.setupDebug(debugPanel);
  }

  get sunColor() {
    return this.uSunColor.value;
  }

  setTarget(target: Object3D) {
    this.lights.setTarget(target);
    this.syncDirection();
  }

  setSkyBackground(node: Node) {
    this.skyBackground = node;
    this.syncBackground();
  }

  applyAtmosphere(sunDirectionToward: Vector3) {
    this.sunDirection.copy(sunDirectionToward).negate();
    const { x, z } = this.sunDirection;
    this.sunDirectionXZ.set(x, z).normalize();
    this.syncDirection();

    sampleLighting(sunDirectionToward.y, this.state);
    this.syncColor();
    this.fog.applyColor(this.state.fogColor);
  }

  private syncDirection = () => {
    this.lights.syncDirection(this.sunDirection);
  };

  private syncColor = () => {
    const { state, settings } = this;
    this.uSunColor.value.copy(state.sunColor).multiply(settings.sunTint);
    this.uSunIntensity.value = state.sunIntensity * settings.sunScale;
    this.uSunRadiance.value
      .copy(this.uSunColor.value)
      .multiplyScalar(this.uSunIntensity.value);
    this.uHemiSkyColor.value.copy(state.skyColor).multiply(settings.skyTint);
    this.uHemiGroundColor.value
      .copy(state.groundColor)
      .multiply(settings.groundTint);
    this.uHemiIntensity.value = state.ambientIntensity * settings.ambientScale;
    this.lights.syncColor(this.uniforms);
  };

  private syncBackground = () => {
    this.stage.mainScene.backgroundNode = this.settings.isBackgroundEnabled
      ? this.skyBackground
      : null;
  };

  private setupDebug(debugPanel: DebugPanel) {
    const { settings } = this;
    const sun = debugPanel.lighting.addFolder({
      title: "Sun",
      expanded: false,
    });
    const hemisphere = debugPanel.lighting.addFolder({
      title: "Hemisphere",
      expanded: false,
    });
    const background = debugPanel.lighting.addFolder({
      title: "Background",
      expanded: false,
    });
    sun
      .addBinding(settings, "sunScale", {
        label: "Intensity scale",
        min: 0,
        max: 4,
      })
      .on("change", this.syncColor);
    sun
      .addBinding(srgbColorTarget(settings.sunTint), "value", {
        label: "Tint",
        view: "color",
        color: { type: "float" },
      })
      .on("change", this.syncColor);
    hemisphere
      .addBinding(settings, "ambientScale", {
        label: "Intensity scale",
        min: 0,
        max: 2,
      })
      .on("change", this.syncColor);
    hemisphere
      .addBinding(srgbColorTarget(settings.skyTint), "value", {
        label: "Sky tint",
        view: "color",
        color: { type: "float" },
      })
      .on("change", this.syncColor);
    hemisphere
      .addBinding(srgbColorTarget(settings.groundTint), "value", {
        label: "Ground tint",
        view: "color",
        color: { type: "float" },
      })
      .on("change", this.syncColor);
    background
      .addBinding(settings, "isBackgroundEnabled", { label: "Enabled" })
      .on("change", this.syncBackground);
  }
}
