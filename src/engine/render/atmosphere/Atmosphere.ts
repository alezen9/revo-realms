import { DirectionalLight } from "three";
import { TOOLING_FLAGS } from "../../debug/toolingFlags";
import { weatherState } from "../../environment/weatherState";
import { renderDevice } from "../RenderDevice";
import { stage } from "../Stage";
import { addAtmosphereBindings } from "./atmosphereDebug";
import { cloudLayer } from "./CloudLayer";
import { fillMultipleScattering } from "./luts/MultipleScatteringLut";
import { fillSkyView } from "./luts/SkyViewLut";
import { fillTransmittance } from "./luts/TransmittanceLut";
import { sampleReflection, Sky, uRainbow } from "./Sky";
import { skyLight } from "./SkyLight";
import { uLightDirection, updateSunAndMoon } from "./sunAndMoon";

class Sunlight extends DirectionalLight {
  colorNode = skyLight.sunRadiance;
}

export class Atmosphere {
  readonly uLightDirection = uLightDirection;
  readonly sunColor = skyLight.sunColor;
  readonly sunRadiance = skyLight.sunRadiance;
  readonly skyLightUp = skyLight.up;
  readonly skyLightAverage = skyLight.average;
  readonly horizonColor = skyLight.horizonColor;
  readonly exposure = skyLight.exposure;
  readonly surfaceIrradiance = skyLight.surfaceIrradiance;
  readonly sunlightThroughClouds = cloudLayer.sunlightThroughClouds;
  readonly sampleReflection = sampleReflection;

  private readonly sunlight = new Sunlight();

  init() {
    stage.mainScene.add(this.sunlight, new Sky());
    this.computeAir();
    this.update(0);
    if (TOOLING_FLAGS.debug) addAtmosphereBindings(this.computeAir);
  }

  update(delta: number) {
    updateSunAndMoon();
    this.sunlight.position.copy(uLightDirection.value);
    cloudLayer.update(delta);
    skyLight.uLightningFlash.value = weatherState.lightningFlash;
    uRainbow.value = weatherState.rainbow;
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
