import {
  Color,
  DirectionalLight,
  HemisphereLight,
  MathUtils,
  Object3D,
  Vector2,
  Vector3,
} from "three";
import { uniform } from "three/tsl";
import type { State } from "../../Game";
import type { AtmospherePass } from "../atmosphere/AtmospherePass";
import { config as atmosphereConfig } from "../atmosphere/atmosphereConfig";
import type { DebugPanel } from "../debug/DebugPanel";
import type { EventBus } from "../events/EventBus";
import type { Stage } from "../scene/Stage";
import type { Environment } from "../world/Environment";

const { SUN_ILLUMINANCE, GROUND_ALBEDO, MOON_LIGHT_COLOR } = atmosphereConfig;
const LIGHT_DISTANCE = 15;
const MOON_ILLUMINANCE = 0.06;
const MOON_SKY_ILLUMINANCE = 0.008;
const HORIZON_LIGHT_FADE = Math.sin(MathUtils.degToRad(2));
const OVERCAST_DIFFUSE_TRANSMITTANCE = 0.5;
const OVERCAST_DIRECTIONAL_SHARE = 0.04;
const CLEAR_MIDDAY_SKY_SHARE = 0.2;

const settings = {
  sunScale: 1,
  ambientScale: 1,
};

export class Lighting {
  private directionalLight: DirectionalLight;
  private hemisphereLight: HemisphereLight;
  private eventBus: EventBus;
  private environment: Environment;
  private atmosphere: AtmospherePass;
  private sunGroundIrradiance = new Vector3();
  private clearSkyIrradiance = new Vector3();
  private overcastGrey = new Vector3();

  readonly directLightDirection = new Vector3();
  private readonly directLightDirectionXZ = new Vector2();
  readonly uDirectLightDirection = uniform(this.directLightDirection);
  readonly uDirectLightDirectionXZ = uniform(this.directLightDirectionXZ);
  readonly uDirectLightColor = uniform(new Color(1, 1, 1));
  readonly uDirectLightShare = uniform(1);
  readonly uUnlitLightShare = uniform(1);
  readonly uDirectLightRadiance = uniform(
    new Color(SUN_ILLUMINANCE, SUN_ILLUMINANCE, SUN_ILLUMINANCE),
  );
  isMoonLight = false;
  uHemiSkyColor = uniform(new Color());
  uHemiGroundColor = uniform(new Color());
  uHemiIntensity = uniform(1);
  uAmbientShare = uniform(1);
  readonly uUnlitSurfaceLight = uniform(new Color());

  constructor(
    stage: Stage,
    debugPanel: DebugPanel,
    eventBus: EventBus,
    environment: Environment,
    atmosphere: AtmospherePass,
  ) {
    this.eventBus = eventBus;
    this.environment = environment;
    this.atmosphere = atmosphere;
    this.directionalLight = this.setupDirectionalLighting();
    stage.mainScene.add(this.directionalLight);

    this.hemisphereLight = new HemisphereLight();
    stage.mainScene.add(this.hemisphereLight);

    this.syncLight();

    this.debugLight(debugPanel);
  }

  setTarget(target: Object3D) {
    this.directionalLight.target = target;
    this.eventBus.on("engine-render-update", this.onEngineUpdate);
  }

  private onEngineUpdate = ({ player }: State) => {
    this.syncLight();
    this.directionalLight.position
      .copy(player.position)
      .addScaledVector(this.directLightDirection, -LIGHT_DISTANCE);
  };

  private syncLight() {
    const { sunDirection, cloudCover, sunThroughClouds } = this.environment;
    const { sunTransmittance, skyLight } = this.atmosphere;
    const nightShare = this.environment.uNightShare.value;
    this.isMoonLight = sunDirection.y < 0;
    this.directLightDirection
      .copy(sunDirection)
      .multiplyScalar(this.isMoonLight ? 1 : -1);
    this.directLightDirectionXZ
      .set(this.directLightDirection.x, this.directLightDirection.z)
      .normalize();

    const sunIlluminance = SUN_ILLUMINANCE * settings.sunScale;
    const directColor = this.isMoonLight ? MOON_LIGHT_COLOR : sunTransmittance;
    const lightColor = this.uDirectLightColor.value;
    lightColor.setRGB(directColor.x, directColor.y, directColor.z);
    const horizonFade = MathUtils.smoothstep(
      Math.abs(sunDirection.y),
      0,
      HORIZON_LIGHT_FADE,
    );
    const sourceIlluminance = this.isMoonLight
      ? MOON_ILLUMINANCE
      : sunIlluminance;
    const directionalShare = MathUtils.lerp(
      OVERCAST_DIRECTIONAL_SHARE,
      1,
      sunThroughClouds,
    );
    const lightIntensity = sourceIlluminance * directionalShare * horizonFade;
    this.uDirectLightShare.value =
      horizonFade * (this.isMoonLight ? MOON_ILLUMINANCE / SUN_ILLUMINANCE : 1);
    this.uDirectLightRadiance.value
      .copy(lightColor)
      .multiplyScalar(lightIntensity);
    this.directionalLight.color.copy(lightColor);
    this.directionalLight.intensity = lightIntensity;

    const { sunGroundIrradiance, clearSkyIrradiance, overcastGrey } = this;
    const sunHeight = Math.max(sunDirection.y, 0);
    sunGroundIrradiance
      .copy(sunTransmittance)
      .multiplyScalar(sunIlluminance * sunHeight);
    clearSkyIrradiance
      .copy(skyLight.zenithIrradiance)
      .multiplyScalar(sunIlluminance * settings.ambientScale)
      .addScaledVector(
        MOON_LIGHT_COLOR,
        MOON_SKY_ILLUMINANCE * nightShare * settings.ambientScale,
      );
    const moonGroundIlluminance =
      MOON_ILLUMINANCE * Math.max(-sunDirection.y, 0) * horizonFade;
    sunGroundIrradiance.addScaledVector(
      MOON_LIGHT_COLOR,
      moonGroundIlluminance,
    );
    const diffuseLight =
      computeLuminance(clearSkyIrradiance) +
      computeLuminance(sunGroundIrradiance);
    overcastGrey.setScalar(diffuseLight * OVERCAST_DIFFUSE_TRANSMITTANCE);
    const skyIrradiance = clearSkyIrradiance.lerp(overcastGrey, cloudCover);
    const hemiSky = this.uHemiSkyColor.value;
    hemiSky.setRGB(skyIrradiance.x, skyIrradiance.y, skyIrradiance.z);
    const directGround = sunGroundIrradiance.multiplyScalar(directionalShare);
    const groundIrradiance = directGround
      .add(skyIrradiance)
      .multiplyScalar(GROUND_ALBEDO);
    const hemiGround = this.uHemiGroundColor.value;
    hemiGround.setRGB(
      groundIrradiance.x,
      groundIrradiance.y,
      groundIrradiance.z,
    );
    this.hemisphereLight.color.copy(hemiSky);
    this.hemisphereLight.groundColor.copy(hemiGround);
    this.hemisphereLight.intensity = 1;
    this.uUnlitSurfaceLight.value
      .copy(hemiSky)
      .add(hemiGround)
      .multiplyScalar(0.5 * this.uHemiIntensity.value)
      .add(this.uDirectLightRadiance.value);
    const daylightSky = SUN_ILLUMINANCE * CLEAR_MIDDAY_SKY_SHARE;
    const ambientShare = computeLuminance(skyIrradiance) / daylightSky;
    this.uAmbientShare.value = ambientShare;
    this.uUnlitLightShare.value = MathUtils.lerp(
      1,
      MathUtils.clamp(ambientShare + lightIntensity / SUN_ILLUMINANCE, 0, 1),
      nightShare,
    );
  }

  private setupDirectionalLighting() {
    const directionalLight = new DirectionalLight();
    directionalLight.position
      .copy(this.environment.sunDirection)
      .multiplyScalar(LIGHT_DISTANCE);
    directionalLight.target = new Object3D();
    return directionalLight;
  }

  private debugLight(debugPanel: DebugPanel) {
    const light = debugPanel.lighting.addFolder({
      title: "Light",
      expanded: false,
    });
    light.addBinding(settings, "sunScale", {
      label: "Sun",
      min: 0,
      max: 4,
      step: 0.01,
    });
    light.addBinding(settings, "ambientScale", {
      label: "Ambient",
      min: 0,
      max: 4,
      step: 0.01,
    });
  }
}

const computeLuminance = (color: Vector3) =>
  color.x * 0.2126 + color.y * 0.7152 + color.z * 0.0722;
