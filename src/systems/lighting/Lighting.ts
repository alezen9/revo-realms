import {
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Object3D,
  Vector2,
  Vector3,
} from "three";
import { type Stage } from "../scene/Stage";
import { type DebugPanel } from "../debug/DebugPanel";
import { type EventBus } from "../events/EventBus";
import type { Assets } from "../assets/Assets";
import { type State } from "../../Game";
import { uniform } from "three/tsl";
import { srgbColorTarget } from "../debug/tweakpaneColor";

const config = {
  LIGHT_POSITION_OFFSET: new Vector3(10, 5, 10),
  directionalColor: new Color(0.96, 0.58, 0.36).convertSRGBToLinear(),
  directionalIntensity: 1.25,
  hemiSkyColor: new Color(0.82, 0.64, 0.53).convertSRGBToLinear(),
  hemiGroundColor: new Color(0.36, 0.31, 0.19).convertSRGBToLinear(),
  hemiIntensity: 0.5,
  fogColor: new Color(0.64, 0.6, 0.48).convertSRGBToLinear(),
  fogDensity: 0.007,
  fogEnabled: true,
  backgroundEnabled: false,
};

export class Lighting {
  private directionalLight: DirectionalLight;
  private hemisphereLight: HemisphereLight;
  private fog: FogExp2;
  private eventBus: EventBus;
  private assets: Assets;
  private stage: Stage;

  sunDirection = config.LIGHT_POSITION_OFFSET.clone().normalize().negate();
  sunDirectionXZ = new Vector2(
    this.sunDirection.x,
    this.sunDirection.z,
  ).normalize();
  uSunDir = uniform(this.sunDirection);
  uSunDirXZ = uniform(this.sunDirectionXZ);
  uSunColor = uniform(config.directionalColor.clone());
  uSunIntensity = uniform(config.directionalIntensity);
  uSunRadiance = uniform(
    config.directionalColor.clone().multiplyScalar(config.directionalIntensity),
  );
  uHemiSkyColor = uniform(config.hemiSkyColor.clone());
  uHemiGroundColor = uniform(config.hemiGroundColor.clone());
  uHemiIntensity = uniform(config.hemiIntensity);

  constructor(
    stage: Stage,
    debugPanel: DebugPanel,
    eventBus: EventBus,
    assets: Assets,
  ) {
    this.assets = assets;
    this.eventBus = eventBus;
    this.stage = stage;
    this.directionalLight = this.setupDirectionalLighting();
    stage.mainScene.add(this.directionalLight);

    this.hemisphereLight = this.setupHemisphereLight();
    stage.mainScene.add(this.hemisphereLight);

    this.fog = new FogExp2(config.fogColor, config.fogDensity);
    this.syncFog();

    eventBus.on("engine-camera-change", this.syncFog);

    this.debugLight(debugPanel);
  }

  get sunColor() {
    return this.uSunColor.value;
  }

  private syncFog = () => {
    const { stage } = this;
    const isPlayerCamera = stage.renderCamera === stage.playerCamera;
    const isFogVisible = config.fogEnabled && isPlayerCamera;
    stage.mainScene.fog = null;
    if (isFogVisible) stage.mainScene.fog = this.fog;
  };

  private syncBackground = () => {
    const { mainScene } = this.stage;
    mainScene.background = null;
    if (config.backgroundEnabled)
      mainScene.background = this.assets.resources.envMapTexture;
  };

  private syncSunDirection() {
    this.sunDirection.copy(config.LIGHT_POSITION_OFFSET).normalize().negate();
    this.sunDirectionXZ
      .set(this.sunDirection.x, this.sunDirection.z)
      .normalize();
  }

  private syncSunRadiance() {
    this.uSunRadiance.value
      .copy(this.uSunColor.value)
      .multiplyScalar(this.uSunIntensity.value);
  }

  private setupHemisphereLight() {
    const hemiLight = new HemisphereLight();
    hemiLight.color.copy(this.uHemiSkyColor.value);
    hemiLight.groundColor.copy(this.uHemiGroundColor.value);
    hemiLight.intensity = this.uHemiIntensity.value;
    hemiLight.position.copy(config.LIGHT_POSITION_OFFSET);
    return hemiLight;
  }

  private setupDirectionalLighting() {
    const directionalLight = new DirectionalLight();
    directionalLight.intensity = this.uSunIntensity.value;
    directionalLight.color.copy(this.uSunColor.value);
    directionalLight.position.copy(config.LIGHT_POSITION_OFFSET);

    directionalLight.target = new Object3D();

    return directionalLight;
  }

  private onEngineUpdate = ({ player }: State) => {
    this.directionalLight.position
      .copy(player.position)
      .add(config.LIGHT_POSITION_OFFSET);
  };

  private debugLight(debugPanel: DebugPanel) {
    const sun = debugPanel.lighting.addFolder({
      title: "Sun",
      expanded: false,
    });
    const hemisphere = debugPanel.lighting.addFolder({
      title: "Hemisphere",
      expanded: false,
    });
    const fog = debugPanel.lighting.addFolder({
      title: "Fog",
      expanded: false,
    });
    const background = debugPanel.lighting.addFolder({
      title: "Background",
      expanded: false,
    });
    const sunOffset = config.LIGHT_POSITION_OFFSET;
    const sunHorizontalRadius = Math.hypot(sunOffset.x, sunOffset.z);
    const sunDirection = {
      value: new Vector2(sunOffset.x, sunOffset.z).normalize(),
    };
    const sunDirectionBinding = sun.addBinding(sunDirection, "value", {
      label: "Direction",
      picker: "inline",
      expanded: true,
      x: { min: -1, max: 1 },
      y: { min: -1, max: 1 },
    });
    sunDirectionBinding.on("change", () => {
      const { value } = sunDirection;
      const angle = Math.atan2(value.y, value.x);
      sunOffset.x = Math.cos(angle) * sunHorizontalRadius;
      sunOffset.z = Math.sin(angle) * sunHorizontalRadius;
      this.syncSunDirection();
    });
    sun
      .addBinding(config.LIGHT_POSITION_OFFSET, "y", {
        label: "Height",
      })
      .on("change", () => this.syncSunDirection());
    sun
      .addBinding(srgbColorTarget(this.uSunColor.value), "value", {
        label: "Color",
        view: "color",
        color: { type: "float" },
      })
      .on("change", () => {
        this.directionalLight.color.copy(this.uSunColor.value);
        this.syncSunRadiance();
      });
    sun
      .addBinding(this.uSunIntensity, "value", {
        min: 0,
        max: 5,
        label: "Intensity",
      })
      .on("change", ({ value }) => {
        this.directionalLight.intensity = value;
        this.syncSunRadiance();
      });
    fog.addBinding(srgbColorTarget(this.fog.color), "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    fog.addBinding(this.fog, "density", {
      label: "Density",
      min: 0,
      max: 0.025,
      step: 0.0001,
    });
    fog
      .addBinding(config, "fogEnabled", {
        label: "Enabled",
      })
      .on("change", this.syncFog);
    background
      .addBinding(config, "backgroundEnabled", {
        label: "Enabled",
      })
      .on("change", this.syncBackground);

    hemisphere
      .addBinding(srgbColorTarget(this.uHemiSkyColor.value), "value", {
        label: "Sky color",
        view: "color",
        color: { type: "float" },
      })
      .on("change", () => {
        this.hemisphereLight.color.copy(this.uHemiSkyColor.value);
      });
    hemisphere
      .addBinding(srgbColorTarget(this.uHemiGroundColor.value), "value", {
        label: "Ground color",
        view: "color",
        color: { type: "float" },
      })
      .on("change", () => {
        this.hemisphereLight.groundColor.copy(this.uHemiGroundColor.value);
      });
    hemisphere
      .addBinding(this.uHemiIntensity, "value", {
        min: 0,
        max: 1,
        label: "Intensity",
      })
      .on("change", ({ value }) => {
        this.hemisphereLight.intensity = value;
      });
  }

  setTarget(target: Object3D) {
    this.directionalLight.target = target;
    this.eventBus.on("engine-render-update", this.onEngineUpdate);
  }
}
