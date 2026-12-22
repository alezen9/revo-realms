import {
  BackSide,
  DirectionalLight,
  MathUtils,
  Mesh,
  SphereGeometry,
  Vector2,
  Vector3,
} from "three";
import {
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  Fn,
  mix,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { stage } from "../Stage";
import { assets } from "../../assets/Assets";
import { timeOfDay } from "../../environment/TimeOfDay";
import { weatherState } from "../../environment/weatherState";
import {
  addAtmosphereLightBindings,
  addAtmosphereMediumBindings,
  addAtmosphereTimeBindings,
} from "./atmosphereDebug";
import { CloudLayer } from "./CloudLayer";
import { computeSolarDirections } from "../../environment/solarOrbit";
import { OBSERVER_ALTITUDE, SUN_ENERGY } from "./luts/atmosphereMedium";
import { fillMultipleScattering } from "./luts/MultipleScatteringLut";
import { SkyViewLut } from "./luts/SkyViewLut";
import {
  fillTransmittance,
  sampleTransmittance,
} from "./luts/TransmittanceLut";
import {
  airglow,
  lunarDisk,
  MOON_ENERGY,
  MOON_FADE_END,
  MOON_FADE_START,
  moonVisibility,
  solarDisk,
} from "./skyColor";
import { SkyLight } from "./SkyLight";
import { renderDevice } from "../RenderDevice";

const SUN_LIGHT_DISTANCE = 15;
const MOON_TINT = vec3(0.88, 0.93, 1);
const LIGHTNING_IN_CLOUDS = vec3(2, 2.15, 2.5);
const RAINBOW_INNER_COS = Math.cos(MathUtils.degToRad(40.2));
const RAINBOW_OUTER_COS = Math.cos(MathUtils.degToRad(42.6));
const RAINBOW_HIGHEST_SUN = Math.sin(MathUtils.degToRad(42));
const RAINBOW_BRIGHTNESS = 0.2;

type SkyRay = [origin: Node<"vec3">, direction: Node<"vec3">];

export class Atmosphere {
  // the key light: the sun by day, the moon once the sun is below the horizon
  readonly uSunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunDirectionXZ = uniform(new Vector2());
  readonly sunIntensity = uniform(0);
  readonly uLightningFlash = uniform(0);
  readonly skyLight = new SkyLight(this);
  readonly sunColor = this.skyLight.sunColor;
  readonly sunRadiance = this.sunColor.mul(this.sunIntensity);
  readonly uSkyIrradianceUp = this.skyLight.up;
  readonly uMeanIrradiance = this.skyLight.average;
  readonly horizonFogColor = this.skyLight.horizonColor;
  readonly exposure = this.skyLight.exposure;
  readonly surfaceIrradiance = this.skyLight.sample;

  private readonly solarDirection = uniform(new Vector3(0, 1, 0));
  private readonly skyView = new SkyViewLut(this.solarDirection);
  private readonly moon = uniform(new Vector3(0, -1, 0));
  private readonly uRainbow = uniform(0);
  private readonly sunlight = Object.assign(new DirectionalLight(), {
    colorNode: this.sunRadiance,
  });
  private sky!: Mesh<SphereGeometry, NodeMaterial>;
  private clouds!: CloudLayer;
  private refreshTimeControl?: VoidFunction;
  private lastHour = Number.NaN;

  init() {
    stage.mainScene.add(this.sunlight);
    this.clouds = new CloudLayer(assets.resources.noise);
    this.refreshTimeControl = addAtmosphereTimeBindings();
    addAtmosphereLightBindings(this.skyLight);
    addAtmosphereMediumBindings(this.computeAir);
    this.sky = this.createSky();
    stage.mainScene.add(this.sky);
    this.computeAir();
    this.update(0);
  }

  private createSky() {
    const projection = cameraProjectionMatrix;
    const isOrthographic = projection.mul(vec4(0, 0, 0, 1)).w.equal(1);
    const orthoScale = float(3).div(projection.mul(vec4(0, 1, 0, 0)).y);
    const direction = isOrthographic.select(
      positionLocal.mul(orthoScale),
      positionLocal,
    );
    const view = cameraViewMatrix.mul(vec4(direction, 0));
    const clip = projection.mul(vec4(view.xyz, 1));
    const material = new NodeMaterial();
    material.side = BackSide;
    material.depthWrite = false;
    material.allowOverride = false;
    material.vertexNode = clip.setZ(
      renderDevice.renderer.reversedDepthBuffer ? 0 : clip.w,
    );
    material.colorNode = vec4(
      this.sampleBackground(cameraPosition, positionLocal),
      1,
    );

    const sky = new Mesh(new SphereGeometry(1, 32, 32), material);
    sky.name = "Sky";
    sky.frustumCulled = false;
    sky.renderOrder = Infinity;
    return sky;
  }

  update(delta: number) {
    this.clouds.update(delta);
    this.uLightningFlash.value = weatherState.lightningFlash;
    this.uRainbow.value = weatherState.rainbow;
    this.syncSun();
  }

  isSunLight(light: unknown) {
    return light === this.sunlight;
  }

  render() {
    renderDevice.renderer.compute([
      this.skyView.updateNode,
      this.skyLight.updateNode,
    ]);
  }

  warmup() {
    this.render();
  }

  private computeAir = () => {
    renderDevice.renderer.compute([fillTransmittance, fillMultipleScattering]);
  };

  private syncSun() {
    const { hour } = timeOfDay;
    if (hour === this.lastHour) return;
    this.lastHour = hour;
    const solar = this.solarDirection.value;
    const moon = this.moon.value;
    computeSolarDirections(hour, solar, moon);
    const isNight = solar.y < 0;
    const direction = this.uSunDirection.value.copy(isNight ? moon : solar);
    this.sunDirectionXZ.value.set(direction.x, direction.z).normalize();
    this.sunIntensity.value = isNight
      ? getMoonIntensity(solar.y)
      : getSunIntensity(solar.y);
    this.sunlight.position.copy(direction).multiplyScalar(SUN_LIGHT_DISTANCE);
    this.refreshTimeControl?.();
  }

  getSunColor = Fn(() => {
    const throughAir = sampleTransmittance(
      float(OBSERVER_ALTITUDE),
      this.uSunDirection.y,
    );
    const isNight = this.solarDirection.y.lessThan(0);
    return throughAir.mul(isNight.select(MOON_TINT, vec3(1)));
  });

  sunlightThroughClouds = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => this.clouds.traceSunlight(position, this.uSunDirection),
  );

  private sampleBackground = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const { solarDirection: sun, moon } = this;
    const altitude = float(OBSERVER_ALTITUDE);
    const sunTint = sampleTransmittance(altitude, sun.y);
    const moonTint = sampleTransmittance(altitude, moon.y).mul(MOON_TINT);
    const disks = solarDisk(ray, sun, sunTint).add(
      lunarDisk(ray, moon, sun, moonTint),
    );
    const sky = this.composeSky(origin, ray, disks, this.uLightningFlash);
    return this.addGround(ray, sky).add(this.rainbow(ray));
  });

  sampleReflection = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sky = this.composeSky(origin, ray, vec3(0), this.uLightningFlash);
    return this.addGround(ray, sky);
  });

  private addGround = Fn<[ray: Node<"vec3">, sky: Node<"vec3">], Node<"vec3">>(
    ([ray, sky]) => {
      const groundShare = float(1).sub(smoothstep(-0.15, 0, ray.y));
      return mix(sky, this.skyLight.down.div(Math.PI), groundShare);
    },
  );

  private rainbow = Fn<[ray: Node<"vec3">], Node<"vec3">>(([ray]) => {
    const sun = this.solarDirection;
    const antisolarCos = ray.dot(sun.negate());
    // 0 at the red outer edge, 1 at the violet inner edge, unclamped so every hue fades out past them
    const band = antisolarCos
      .sub(RAINBOW_OUTER_COS)
      .div(RAINBOW_INNER_COS - RAINBOW_OUTER_COS);
    const red = float(1).sub(band.sub(0.15).abs().mul(2.6)).max(0);
    const green = float(1).sub(band.sub(0.5).abs().mul(2.6)).max(0);
    const blue = float(1).sub(band.sub(0.85).abs().mul(2.6)).max(0);
    const sunLow = float(1).sub(
      smoothstep(RAINBOW_HIGHEST_SUN - 0.08, RAINBOW_HIGHEST_SUN, sun.y),
    );
    const sunUp = smoothstep(0, 0.04, sun.y);
    const aboveGround = smoothstep(-0.02, 0.03, ray.y);
    const visibility = this.uRainbow
      .mul(this.skyLight.sunThroughClouds)
      .mul(sunLow)
      .mul(sunUp)
      .mul(aboveGround)
      .mul(RAINBOW_BRIGHTNESS);
    return vec3(red, green, blue).mul(this.sunRadiance).mul(visibility);
  });

  composeSky = Fn<
    [...SkyRay, diskRadiance: Node<"vec3">, lightningFlash: Node<"float">],
    Node<"vec3">
  >(([origin, ray, diskRadiance, lightningFlash]) => {
    const { solarDirection: sun, moon } = this;
    const upperSky = this.skyView.sample(ray).add(airglow(ray)).toVar();
    const isNight = sun.y.lessThan(-0.02);
    const lightDirection = isNight.select(moon, sun).toVar();
    const cloudEnergy = isNight.select(
      MOON_TINT.mul(moonVisibility(sun.y).mul(MOON_ENERGY)),
      vec3(SUN_ENERGY),
    );
    const cloud = this.clouds
      .sample(origin, ray, lightDirection, cloudEnergy, upperSky)
      .toVar();
    const flashGlow = LIGHTNING_IN_CLOUDS.mul(lightningFlash);
    const behindClouds = upperSky.add(diskRadiance);
    return mix(behindClouds, cloud.rgb.add(flashGlow), cloud.a);
  });
}

export const atmosphere = new Atmosphere();

const getSunIntensity = (sunHeight: number) =>
  SUN_ENERGY * MathUtils.smoothstep(sunHeight, 0, 0.006);

const getMoonIntensity = (sunHeight: number) =>
  MOON_ENERGY *
  (1 - MathUtils.smoothstep(sunHeight, MOON_FADE_END, MOON_FADE_START));
