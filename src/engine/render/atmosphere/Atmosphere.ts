import { DirectionalLight } from "three";
import { weatherState } from "../../environment/weatherState";
import { renderDevice } from "../RenderDevice";
import { stage } from "../Stage";
import {
  addAtmosphereCloudBindings,
  addAtmosphereLightBindings,
  addAtmosphereMediumBindings,
  addAtmosphereTimeBindings,
} from "./atmosphereDebug";
import { cloudLayer } from "./CloudLayer";
import { fillMultipleScattering } from "./luts/MultipleScatteringLut";
import { fillSkyView } from "./luts/SkyViewLut";
import { fillTransmittance } from "./luts/TransmittanceLut";
import { getReflectedSky, Sky, uRainbow } from "./Sky";
import { uLightningFlash } from "./skyColor";
import { skyLight } from "./SkyLight";
import {
  uLightDirection,
  uLightIntensity,
  updateSunAndMoon,
} from "./sunAndMoon";

export class Atmosphere {
  // the key light: the sun by day, the moon once the sun is below the horizon
  readonly uSunDirection = uLightDirection;
  readonly sunDirectionXZ = uLightDirection.xz.normalize();
  readonly sunIntensity = uLightIntensity;
  readonly sunColor = skyLight.sunColor;
  readonly sunRadiance = skyLight.sunRadiance;
  readonly uSkyIrradianceUp = skyLight.up;
  readonly uMeanIrradiance = skyLight.average;
  readonly horizonFogColor = skyLight.horizonColor;
  readonly exposure = skyLight.exposure;
  readonly surfaceIrradiance = skyLight.sample;
  readonly sunlightThroughClouds = cloudLayer.traceSunlight;
  readonly sampleReflection = getReflectedSky;

  private readonly sunlight = Object.assign(new DirectionalLight(), {
    colorNode: skyLight.sunRadiance,
  });
  private refreshTimeControl?: VoidFunction;

  init() {
    stage.mainScene.add(this.sunlight, new Sky());
    this.refreshTimeControl = addAtmosphereTimeBindings();
    addAtmosphereLightBindings(skyLight);
    addAtmosphereCloudBindings(cloudLayer);
    addAtmosphereMediumBindings(this.computeAir);
    this.computeAir();
    this.update(0);
  }

  update(delta: number) {
    updateSunAndMoon();
    this.sunlight.position.copy(uLightDirection.value);
    cloudLayer.update(delta);
    uLightningFlash.value = weatherState.lightningFlash;
    uRainbow.value = weatherState.rainbow;
    this.refreshTimeControl?.();
  }

  render() {
    renderDevice.renderer.compute([fillSkyView, skyLight.updateNode]);
  }

  warmup() {
    this.render();
  }

  isSunLight(light: unknown) {
    return light === this.sunlight;
  }

  private computeAir = () => {
    renderDevice.renderer.compute([fillTransmittance, fillMultipleScattering]);
  };
}

export const atmosphere = new Atmosphere();
