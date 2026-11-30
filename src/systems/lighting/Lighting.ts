import {
  Color,
  DirectionalLight,
  MathUtils,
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
import type { Environment } from "../world/Environment";
import { type State } from "../../Game";
import { uniform } from "three/tsl";
import { srgbColorTarget } from "../debug/tweakpaneColor";

const config = {
  SUN_DISTANCE: 15,
  directionalColor: new Color(0.96, 0.58, 0.36).convertSRGBToLinear(),
  directionalIntensity: 1.25,
  hemiSkyColor: new Color(0.82, 0.64, 0.53).convertSRGBToLinear(),
  hemiGroundColor: new Color(0.36, 0.31, 0.19).convertSRGBToLinear(),
  hemiIntensity: 0.5,
  fogColor: new Color(0.64, 0.6, 0.48).convertSRGBToLinear(),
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
  private environment: Environment;

  sunDirection = new Vector3();
  sunDirectionXZ = new Vector2();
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
    environment: Environment,
  ) {
    this.assets = assets;
    this.eventBus = eventBus;
    this.stage = stage;
    this.environment = environment;
    this.directionalLight = this.setupDirectionalLighting();
    stage.mainScene.add(this.directionalLight);

    this.hemisphereLight = this.setupHemisphereLight();
    stage.mainScene.add(this.hemisphereLight);

    this.fog = new FogExp2(config.fogColor, environment.fogDensity);
    this.syncFog();
    this.syncSun();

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

  private syncSun() {
    const {
      sunDirection,
      sunLightTint,
      skyLightRatio,
      cloudCover,
      cloudTransmittance,
    } = this.environment;
    this.sunDirection.copy(sunDirection).negate();
    this.sunDirectionXZ
      .set(this.sunDirection.x, this.sunDirection.z)
      .normalize();

    const sunColor = this.uSunColor.value;
    sunColor.copy(config.directionalColor);
    sunColor.r *= sunLightTint.x;
    sunColor.g *= sunLightTint.y;
    sunColor.b *= sunLightTint.z;
    this.uSunIntensity.value = config.directionalIntensity;
    this.uSunRadiance.value
      .copy(sunColor)
      .multiplyScalar(config.directionalIntensity);
    this.directionalLight.color.copy(sunColor);
    this.directionalLight.intensity = config.directionalIntensity;

    const clearSkyIntensity = config.hemiIntensity * skyLightRatio;
    const sunLuminance =
      sunColor.r * 0.2126 + sunColor.g * 0.7152 + sunColor.b * 0.0722;
    const sunHeight = Math.max(sunDirection.y, 0);
    const sunOnGround = config.directionalIntensity * sunHeight * sunLuminance;
    const overcastSkyIntensity =
      (clearSkyIntensity + sunOnGround) * cloudTransmittance;
    const hemiIntensity = MathUtils.lerp(
      clearSkyIntensity,
      overcastSkyIntensity,
      cloudCover,
    );
    this.uHemiIntensity.value = hemiIntensity;
    this.hemisphereLight.intensity = hemiIntensity;
    this.fog.color.copy(config.fogColor).multiplyScalar(skyLightRatio);
    this.fog.density = this.environment.fogDensity;
  }

  private setupHemisphereLight() {
    const hemiLight = new HemisphereLight();
    hemiLight.color.copy(this.uHemiSkyColor.value);
    hemiLight.groundColor.copy(this.uHemiGroundColor.value);
    hemiLight.intensity = this.uHemiIntensity.value;
    return hemiLight;
  }

  private setupDirectionalLighting() {
    const directionalLight = new DirectionalLight();
    directionalLight.intensity = this.uSunIntensity.value;
    directionalLight.color.copy(this.uSunColor.value);
    directionalLight.position
      .copy(this.environment.sunDirection)
      .multiplyScalar(config.SUN_DISTANCE);

    directionalLight.target = new Object3D();

    return directionalLight;
  }

  private onEngineUpdate = ({ player }: State) => {
    this.syncSun();
    this.directionalLight.position
      .copy(player.position)
      .addScaledVector(this.environment.sunDirection, config.SUN_DISTANCE);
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
    sun.addBinding(srgbColorTarget(config.directionalColor), "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    sun.addBinding(config, "directionalIntensity", {
      min: 0,
      max: 5,
      label: "Intensity",
    });
    fog.addBinding(srgbColorTarget(config.fogColor), "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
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
    hemisphere.addBinding(config, "hemiIntensity", {
      min: 0,
      max: 1,
      label: "Intensity",
    });
  }

  setTarget(target: Object3D) {
    this.directionalLight.target = target;
    this.eventBus.on("engine-render-update", this.onEngineUpdate);
  }
}
