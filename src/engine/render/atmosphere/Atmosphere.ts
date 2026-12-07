import {
  BackSide,
  Color,
  DirectionalLight,
  HemisphereLight,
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
  Loop,
  mix,
  positionLocal,
  screenUV,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { stage } from "../Stage";
import { assets } from "../../assets/Assets";
import { timeOfDay } from "../../environment/TimeOfDay";
import {
  addAtmosphereExposureBindings,
  addAtmosphereMediumBindings,
  addAtmosphereTimeBindings,
} from "./atmosphereDebug";
import {
  blendLighting,
  createLightingState,
  getExposureStops,
  getGroundBounce,
  getGroundIrradiance,
  getGoldenHourSaturation,
  getMoonIntensity,
  getSunIntensity,
  readSkyCapture,
} from "./atmosphereLighting";
import { SKY_CAPTURE_TEXELS, SkyCapture } from "./SkyCapture";
import { CloudLayer } from "./CloudLayer";
import { computeSolarDirections } from "../../environment/solarOrbit";
import { OBSERVER_ALTITUDE } from "./luts/atmosphereMedium";
import { AtmosphereLutPass } from "../passes/AtmosphereLutPass";
import {
  lowerHemisphere,
  lunarLight,
  nightSky,
  solarDisk,
  solarHalo,
} from "./skyColor";
import { renderDevice } from "../RenderDevice";

const SUN_LIGHT_DISTANCE = 15;
const EXPOSURE_ADAPTATION_SECONDS = 0.6;
const LIGHT_ADAPTATION_SECONDS = 0.5;
const SKY_SAMPLES = 32;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const HORIZON_SAMPLES = 8;
const HORIZON_HEIGHT = 0.05;
const HORIZON_SPREAD = Math.sqrt(1 - HORIZON_HEIGHT ** 2);
const CLOUD_SAMPLES = 4;
const CLOUD_SAMPLE_SPREAD = 150;
const MOON_TINT = vec3(0.71, 0.8, 1);

type SkyRay = [origin: Node<"vec3">, direction: Node<"vec3">];

export class Atmosphere {
  // the key light: the sun by day, the moon once the sun is below the horizon
  readonly uSunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunDirectionXZ = uniform(new Vector2());
  readonly sunColor = uniform(new Color());
  readonly sunIntensity = uniform(0);
  readonly sunRadiance = uniform(new Color());
  readonly saturation = uniform(1);

  private readonly solarDirection = uniform(new Vector3(0, 1, 0));
  private readonly skyAmbientColor = uniform(new Color());
  private readonly groundAmbientColor = uniform(new Color());
  private readonly lightingState = createLightingState();
  private readonly capturedLighting = createLightingState();
  private readonly groundIrradiance = new Color();
  private readonly captureOrigin = uniform(new Vector3());
  readonly horizonFogColor = uniform(this.lightingState.fogColor);
  private readonly sunlight = new DirectionalLight();
  private readonly hemisphere = new HemisphereLight();
  private sky!: Mesh<SphereGeometry, NodeMaterial>;
  private readonly moon = uniform(new Vector3(0, -1, 0));
  readonly lutPass = new AtmosphereLutPass();
  private clouds!: CloudLayer;
  skyCapture!: SkyCapture;
  private isSnapPending = false;
  private readonly exposureSettings = {
    compensation: 0,
    current: 2,
  };
  private exposureStops = 1;
  private baselineExposureStops = 1;
  private refreshTimeControl?: VoidFunction;
  private lastHour = Number.NaN;
  private lastJumpRevision = timeOfDay.jumpRevision;

  init() {
    stage.mainScene.add(this.sunlight, this.hemisphere);
    this.clouds = new CloudLayer(assets.resources.noise);
    this.skyCapture = new SkyCapture(this.captureSky(), this.onSkyCapture);
    this.refreshTimeControl = addAtmosphereTimeBindings();
    addAtmosphereExposureBindings(this.exposureSettings, this.snapExposure);
    addAtmosphereMediumBindings(this.onMediumChange);
    this.sky = this.createSky();
    stage.mainScene.add(this.sky);
    this.update(0);
    this.snapExposure();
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
    this.syncSun();
    const { jumpRevision } = timeOfDay;
    const hasTimeJumped = jumpRevision !== this.lastJumpRevision;
    this.lastJumpRevision = jumpRevision;
    if (hasTimeJumped) this.skyCapture.requestCapture();
    this.skyCapture.update(delta);
    this.captureOrigin.value.copy(stage.currentCamera.position);

    const { isSnapPending } = this;
    this.isSnapPending = false;
    const lightAdaptation = 1 - Math.exp(-delta / LIGHT_ADAPTATION_SECONDS);
    const exposureAdaptation =
      1 - Math.exp(-delta / EXPOSURE_ADAPTATION_SECONDS);
    blendLighting(
      this.lightingState,
      this.capturedLighting,
      isSnapPending ? 1 : lightAdaptation,
    );
    this.syncLighting();
    this.syncExposure(isSnapPending ? 1 : exposureAdaptation);
  }

  get exposure() {
    return this.exposureSettings.current;
  }

  dispose() {
    this.sky.removeFromParent();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sunlight.removeFromParent();
    this.hemisphere.removeFromParent();
  }

  isSunLight(light: unknown) {
    return light === this.sunlight;
  }

  private onSkyCapture = (pixels: ArrayLike<number>, isRequested: boolean) => {
    readSkyCapture(pixels, this.capturedLighting);
    if (isRequested) this.isSnapPending = true;
  };

  private snapExposure = () => this.syncExposure(1);

  private onMediumChange = () => {
    this.lutPass.invalidate();
    this.skyCapture.requestCapture();
  };

  private syncExposure(blend: number) {
    const targetStops =
      this.baselineExposureStops + this.exposureSettings.compensation;
    if (this.exposureStops === targetStops) return;
    this.exposureStops = MathUtils.lerp(this.exposureStops, targetStops, blend);
    this.exposureSettings.current = 2 ** this.exposureStops;
  }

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
    this.lutPass.skyView.setSunElevation(Math.asin(solar.y));
    this.sunlight.position.copy(direction).multiplyScalar(SUN_LIGHT_DISTANCE);
    this.saturation.value = getGoldenHourSaturation(solar.y);
    this.refreshTimeControl?.();
  }

  private syncLighting() {
    const { lightingState, sunlight, hemisphere, groundIrradiance } = this;
    const sunHeight = this.uSunDirection.value.y;
    const isNight = this.solarDirection.value.y < 0;
    const sunIntensity = isNight
      ? getMoonIntensity(sunHeight)
      : getSunIntensity(sunHeight);
    getGroundIrradiance(
      lightingState,
      sunIntensity,
      sunHeight,
      groundIrradiance,
    );
    this.baselineExposureStops = getExposureStops(groundIrradiance);
    const groundColor = getGroundBounce(
      groundIrradiance,
      this.groundAmbientColor.value,
    );
    const { sunColor, skyColor } = lightingState;
    this.sunColor.value.copy(sunColor);
    this.sunIntensity.value = sunIntensity;
    this.sunRadiance.value.copy(sunColor).multiplyScalar(sunIntensity);
    this.skyAmbientColor.value.copy(skyColor);

    sunlight.color.copy(sunColor);
    sunlight.intensity = sunIntensity;
    hemisphere.color.copy(skyColor);
    hemisphere.groundColor.copy(groundColor);
  }

  readonly ambientLight = Fn<[skyWeight: Node<"float">], Node<"vec3">>(
    ([skyWeight]) =>
      mix(this.groundAmbientColor.rgb, this.skyAmbientColor.rgb, skyWeight),
  );

  private sunlightRadiance = Fn<[response: Node<"float">], Node<"vec3">>(
    ([response]) => this.sunRadiance.rgb.mul(response),
  );

  sampleLighting(normalWorld: Node<"vec3">) {
    return this.sampleLightingResponse(
      normalWorld.y.mul(0.5).add(0.5),
      normalWorld.dot(this.uSunDirection).max(0),
    );
  }

  sampleLightingResponse(
    skyWeight: number | Node<"float">,
    sunResponse: number | Node<"float">,
  ) {
    return {
      ambient: this.ambientLight(skyWeight),
      directSun: this.sunlightRadiance(sunResponse),
    };
  }

  sunlightThroughClouds = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => this.clouds.traceSunlight(position, this.uSunDirection),
  );

  private sampleBackground = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.lutPass.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.solarDirection.y)
      .toVar();
    return this.composeSky(
      origin,
      ray,
      sunTint,
      solarDisk(ray, this.solarDirection, sunTint),
      this.horizonFogColor.rgb,
    );
  });

  sampleReflection = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.lutPass.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.solarDirection.y)
      .toVar();
    return this.composeSky(
      origin,
      ray,
      sunTint,
      vec3(0),
      lowerHemisphere(this.solarDirection, sunTint),
    );
  });

  private captureSky = Fn(() => {
    const origin = this.captureOrigin;
    const sun = this.solarDirection;
    const sunTint = this.lutPass.transmittance
      .sample(float(OBSERVER_ALTITUDE), sun.y)
      .toVar();
    const keyTransmittance = this.lutPass.transmittance.sample(
      float(OBSERVER_ALTITUDE),
      this.uSunDirection.y,
    );
    const keyTint = sun.y.lessThan(0).select(MOON_TINT, vec3(1));
    const keyColor = keyTransmittance.mul(keyTint);
    const groundRadiance = lowerHemisphere(sun, sunTint).toVar();
    const noDisk = vec3(0);

    const skyRadiance = vec3(0).toVar();
    Loop(SKY_SAMPLES, ({ i }) => {
      const share = float(i).add(0.5).div(SKY_SAMPLES);
      const radius = share.sqrt();
      const height = float(1).sub(share).sqrt();
      const azimuth = float(i).mul(GOLDEN_ANGLE);
      const x = azimuth.cos().mul(radius);
      const z = azimuth.sin().mul(radius);
      const ray = vec3(x, height, z);
      const radiance = this.composeSky(
        origin,
        ray,
        sunTint,
        noDisk,
        groundRadiance,
      );
      skyRadiance.addAssign(radiance);
    });

    const horizonRadiance = vec3(0).toVar();
    Loop(HORIZON_SAMPLES, ({ i }) => {
      const azimuth = float(i).mul((2 * Math.PI) / HORIZON_SAMPLES);
      const x = azimuth.cos().mul(HORIZON_SPREAD);
      const z = azimuth.sin().mul(HORIZON_SPREAD);
      const ray = vec3(x, HORIZON_HEIGHT, z);
      const radiance = this.composeSky(
        origin,
        ray,
        sunTint,
        noDisk,
        groundRadiance,
      );
      horizonRadiance.addAssign(radiance);
    });

    const cloudSunlight = this.sunlightThroughClouds(origin).toVar();
    Loop(CLOUD_SAMPLES, ({ i }) => {
      const angle = float(i).mul((2 * Math.PI) / CLOUD_SAMPLES);
      const direction = vec3(angle.cos(), 0, angle.sin());
      const position = origin.add(direction.mul(CLOUD_SAMPLE_SPREAD));
      const sunlight = this.sunlightThroughClouds(position);
      cloudSunlight.addAssign(sunlight);
    });

    const skyIrradiance = skyRadiance.mul(Math.PI / SKY_SAMPLES);
    const fogColor = horizonRadiance.div(HORIZON_SAMPLES);
    const cloudAverage = cloudSunlight.div(CLOUD_SAMPLES + 1);
    const texel = screenUV.x.mul(SKY_CAPTURE_TEXELS).floor();
    const fogOrClouds = texel
      .lessThan(3)
      .select(vec4(fogColor, 1), vec4(cloudAverage, 0, 0, 1));
    const skyOrRest = texel
      .lessThan(2)
      .select(vec4(skyIrradiance, 1), fogOrClouds);
    return texel.lessThan(1).select(vec4(keyColor, 1), skyOrRest);
  });

  private composeSky = Fn<
    [
      ...SkyRay,
      sunTint: Node<"vec3">,
      diskRadiance: Node<"vec3">,
      groundRadiance: Node<"vec3">,
    ],
    Node<"vec3">
  >(([origin, ray, sunTint, diskRadiance, groundRadiance]) => {
    const { solarDirection: sun, moon, lutPass } = this;
    const cloudTint = lutPass.transmittance.sample(float(1.3), sun.y);
    const upperSky = lutPass.skyView
      .sample(ray, sun)
      .add(nightSky(ray, sun))
      .add(solarHalo(ray, sun, sunTint))
      .add(lunarLight(ray, moon, sun))
      .add(diskRadiance);

    const groundShare = float(1).sub(smoothstep(-0.15, 0.015, ray.y));
    const background = mix(upperSky, groundRadiance, groundShare);
    const cloud = this.clouds.sample(origin, ray, sun, cloudTint).toVar();
    return mix(background, cloud.rgb, cloud.a);
  });
}

export const atmosphere = new Atmosphere();
