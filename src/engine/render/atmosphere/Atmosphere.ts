import {
  BackSide,
  Color,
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
  If,
  Loop,
  mix,
  positionLocal,
  screenUV,
  smoothstep,
  uint,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node } from "three/webgpu";
import { stage } from "../Stage";
import { assets } from "../../assets/Assets";
import { timeOfDay } from "../../environment/TimeOfDay";
import { weatherState } from "../../environment/weatherState";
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
  getUpwardIrradiance,
  getMoonIntensity,
  MOON_ENERGY,
  getSunIntensity,
  readSkyCapture,
  SKY_SAMPLE_OFFSET,
  skySampleDirections,
} from "./atmosphereLighting";
import { SKY_CAPTURE_TEXELS, SkyCapture } from "./SkyCapture";
import { CloudLayer } from "./CloudLayer";
import { computeSolarDirections } from "../../environment/solarOrbit";
import { OBSERVER_ALTITUDE, SUN_ENERGY } from "./luts/atmosphereMedium";
import { AtmosphereLutPass } from "../passes/AtmosphereLutPass";
import { airglow, lunarDisk, moonVisibility, solarDisk } from "./skyColor";
import { renderDevice } from "../RenderDevice";

const SUN_LIGHT_DISTANCE = 15;
const EXPOSURE_ADAPTATION_SECONDS = 0.6;
const LIGHT_ADAPTATION_SECONDS = 0.5;
const SKY_IRRADIANCE_SCALE = 1.35;
const HORIZON_SAMPLES = 8;
const HORIZON_HEIGHT = 0.05;
const HORIZON_SPREAD = Math.sqrt(1 - HORIZON_HEIGHT ** 2);
const CLOUD_SAMPLES = 4;
const CLOUD_SAMPLE_SPREAD = 150;
const MOON_TINT = vec3(0.88, 0.93, 1);
const LIGHTNING_COLOR = new Color(0.8, 0.86, 1);
const LIGHTNING_IRRADIANCE = 1.5;
const LIGHTNING_CLOUD_GLOW = 2.5;
const RAINBOW_INNER_COS = Math.cos(MathUtils.degToRad(40.2));
const RAINBOW_OUTER_COS = Math.cos(MathUtils.degToRad(42.6));
const RAINBOW_HIGHEST_SUN = Math.sin(MathUtils.degToRad(42));
const RAINBOW_BRIGHTNESS = 0.2;

type SkyRay = [origin: Node<"vec3">, direction: Node<"vec3">];

export class Atmosphere {
  // the key light: the sun by day, the moon once the sun is below the horizon
  readonly uSunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunDirectionXZ = uniform(new Vector2());
  readonly sunColor = uniform(new Color());
  readonly sunIntensity = uniform(0);
  readonly sunRadiance = uniform(new Color());

  private readonly solarDirection = uniform(new Vector3(0, 1, 0));
  readonly uSkyIrradianceUp = uniform(new Color());
  readonly uMeanIrradiance = uniform(new Color());
  private readonly uGroundBounce = uniform(new Color());
  private readonly lightingState = createLightingState();
  private readonly capturedLighting = createLightingState();
  private readonly ambientIrradiance = this.lightingState.skyIrradiance.map(
    () => uniform(new Color(0, 0, 0)),
  );
  private readonly groundIrradiance = new Color();
  private readonly captureOrigin = uniform(new Vector3());
  readonly horizonFogColor = uniform(this.lightingState.fogColor);
  private readonly sunlight = new DirectionalLight();
  private sky!: Mesh<SphereGeometry, NodeMaterial>;
  private readonly moon = uniform(new Vector3(0, -1, 0));
  private readonly uLightningFlash = uniform(0);
  private readonly uRainbow = uniform(0);
  readonly lutPass = new AtmosphereLutPass();
  private clouds!: CloudLayer;
  skyCapture!: SkyCapture;
  private shouldSnapCapture = true;
  private isSnapPending = false;
  hasLightingSnapped = false;
  private readonly exposureSettings = {
    compensation: 0,
    current: 2,
  };
  private exposureStops = 1;
  private baselineExposureStops = 1;
  private refreshTimeControl?: VoidFunction;
  private lastHour = Number.NaN;
  private lastJumpRevision = timeOfDay.jumpRevision;
  private lastCloudCover = weatherState.cloudCover;

  init() {
    stage.mainScene.add(this.sunlight);
    this.clouds = new CloudLayer(
      assets.resources.noise,
      this.lutPass.transmittance,
    );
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
    this.uLightningFlash.value = weatherState.lightningFlash;
    this.syncSun();
    const { jumpRevision } = timeOfDay;
    const hasTimeJumped = jumpRevision !== this.lastJumpRevision;
    const { cloudCover } = weatherState;
    const hasWeatherJumped = Math.abs(cloudCover - this.lastCloudCover) >= 0.1;
    this.lastJumpRevision = jumpRevision;
    this.lastCloudCover = cloudCover;
    if (hasTimeJumped) this.shouldSnapCapture = true;
    if (hasTimeJumped || hasWeatherJumped) this.skyCapture.requestCapture();
    this.skyCapture.update(delta);
    this.captureOrigin.value.copy(stage.mainCamera.position);

    this.hasLightingSnapped = this.isSnapPending;
    this.isSnapPending = false;
    const lightAdaptation = 1 - Math.exp(-delta / LIGHT_ADAPTATION_SECONDS);
    const exposureAdaptation =
      1 - Math.exp(-delta / EXPOSURE_ADAPTATION_SECONDS);
    blendLighting(
      this.lightingState,
      this.capturedLighting,
      this.hasLightingSnapped ? 1 : lightAdaptation,
    );
    this.syncLighting();
    this.syncExposure(this.hasLightingSnapped ? 1 : exposureAdaptation);
    this.uRainbow.value =
      weatherState.rainbow * this.lightingState.cloudSunlight;
  }

  get exposure() {
    return this.exposureSettings.current;
  }

  isSunLight(light: unknown) {
    return light === this.sunlight;
  }

  private onSkyCapture = (pixels: ArrayLike<number>) => {
    readSkyCapture(pixels, this.capturedLighting);
    this.isSnapPending = this.shouldSnapCapture;
    this.shouldSnapCapture = false;
  };

  private snapExposure = () => this.syncExposure(1);

  private onMediumChange = () => {
    this.lutPass.invalidate();
    this.skyCapture.requestCapture();
  };

  private syncExposure(blend: number) {
    const { compensation } = this.exposureSettings;
    const targetStops = this.baselineExposureStops + compensation;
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
    const wasNight = solar.y < 0;
    computeSolarDirections(hour, solar, moon);
    const isNight = solar.y < 0;
    if (isNight !== wasNight) this.skyCapture.requestCapture();
    const direction = this.uSunDirection.value.copy(isNight ? moon : solar);
    this.sunDirectionXZ.value.set(direction.x, direction.z).normalize();
    this.lutPass.skyView.setSunElevation(Math.asin(solar.y));
    this.sunlight.position.copy(direction).multiplyScalar(SUN_LIGHT_DISTANCE);
    this.refreshTimeControl?.();
  }

  private syncLighting() {
    const { lightingState, sunlight, groundIrradiance } = this;
    const sunHeight = this.uSunDirection.value.y;
    const solarHeight = this.solarDirection.value.y;
    const sunIntensity =
      solarHeight < 0
        ? getMoonIntensity(solarHeight)
        : getSunIntensity(sunHeight);
    const { sunColor, cloudSunlight, skyIrradiance } = lightingState;
    const upward = getUpwardIrradiance(
      skyIrradiance,
      this.uSkyIrradianceUp.value,
    );
    upward.multiplyScalar(SKY_IRRADIANCE_SCALE);
    const directOnGround =
      sunIntensity * Math.max(sunHeight, 0) * cloudSunlight;
    groundIrradiance.copy(sunColor).multiplyScalar(directOnGround).add(upward);
    this.baselineExposureStops = getExposureStops(
      groundIrradiance,
      solarHeight,
    );
    getGroundBounce(groundIrradiance, this.uGroundBounce.value);
    this.syncAmbientIrradiance();

    this.sunColor.value.copy(sunColor);
    this.sunIntensity.value = sunIntensity;
    this.sunRadiance.value.copy(sunColor).multiplyScalar(sunIntensity);

    sunlight.color.copy(sunColor);
    sunlight.intensity = sunIntensity;
    this.addLightningFlash();
  }

  // added after exposure is set, the eye has no time to adapt to a flash
  private addLightningFlash() {
    const flash = this.uLightningFlash.value * LIGHTNING_IRRADIANCE;
    if (flash === 0) return;
    const r = LIGHTNING_COLOR.r * flash;
    const g = LIGHTNING_COLOR.g * flash;
    const b = LIGHTNING_COLOR.b * flash;
    const ambient = this.ambientIrradiance[0].value;
    ambient.setRGB(ambient.r + r, ambient.g + g, ambient.b + b);
    const mean = this.uMeanIrradiance.value;
    mean.setRGB(mean.r + r, mean.g + g, mean.b + b);
    const up = this.uSkyIrradianceUp.value;
    up.setRGB(up.r + r, up.g + g, up.b + b);
  }

  private syncAmbientIrradiance() {
    const { skyIrradiance } = this.lightingState;
    const coefficients = this.ambientIrradiance;
    for (let i = 0; i < coefficients.length; i++) {
      coefficients[i].value
        .copy(skyIrradiance[i])
        .multiplyScalar(SKY_IRRADIANCE_SCALE);
    }

    const c0 = coefficients[0].value;
    const cy = coefficients[2].value;
    const cyy = coefficients[8].value;
    const ground = this.uGroundBounce.value;
    const groundRed = ground.r * 0.5;
    const groundGreen = ground.g * 0.5;
    const groundBlue = ground.b * 0.5;
    this.uMeanIrradiance.value.setRGB(
      c0.r + groundRed,
      c0.g + groundGreen,
      c0.b + groundBlue,
    );

    // fold the ground hemisphere and the constant part of (3*y*y - 1) before shading
    c0.r += groundRed - cyy.r;
    c0.g += groundGreen - cyy.g;
    c0.b += groundBlue - cyy.b;
    cy.r -= groundRed;
    cy.g -= groundGreen;
    cy.b -= groundBlue;
    cyy.multiplyScalar(3);
  }

  readonly surfaceIrradiance = Fn<[normal: Node<"vec3">], Node<"vec3">>(
    ([normal]) => {
      const [c0, cx, cy, cz, cxy, cyz, cxz, cxxzz, cyy] =
        this.ambientIrradiance;
      const x = normal.x;
      const y = normal.y;
      const z = normal.z;
      return c0.rgb
        .add(cx.rgb.mul(x))
        .add(cy.rgb.mul(y))
        .add(cz.rgb.mul(z))
        .add(cxy.rgb.mul(x.mul(y)))
        .add(cyz.rgb.mul(y.mul(z)))
        .add(cxz.rgb.mul(x.mul(z)))
        .add(cxxzz.rgb.mul(x.mul(x).sub(z.mul(z))))
        .add(cyy.rgb.mul(y.mul(y)))
        .max(0);
    },
  );

  sunlightThroughClouds = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => this.clouds.traceSunlight(position, this.uSunDirection),
  );

  private sampleBackground = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const { solarDirection: sun, moon, lutPass } = this;
    const altitude = float(OBSERVER_ALTITUDE);
    const sunTint = lutPass.transmittance.sample(altitude, sun.y);
    const moonTint = lutPass.transmittance
      .sample(altitude, moon.y)
      .mul(MOON_TINT);
    const disks = solarDisk(ray, sun, sunTint).add(
      lunarDisk(ray, moon, sun, moonTint),
    );
    const sky = this.composeSky(origin, ray, disks, this.uLightningFlash);
    return sky.add(this.rainbow(ray));
  });

  sampleReflection = Fn<SkyRay, Node<"vec3">>(([origin, direction]) =>
    this.composeSky(
      origin,
      direction.normalize(),
      vec3(0),
      this.uLightningFlash,
    ),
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
      .mul(sunLow)
      .mul(sunUp)
      .mul(aboveGround)
      .mul(RAINBOW_BRIGHTNESS);
    return vec3(red, green, blue).mul(this.sunRadiance).mul(visibility);
  });

  private captureSky = Fn(() => {
    const origin = this.captureOrigin;
    const sun = this.solarDirection;
    const texel = screenUV.x.mul(SKY_CAPTURE_TEXELS).floor();
    const directions = uniformArray<"vec3">(skySampleDirections, "vec3");
    const value = vec3(0).toVar();
    If(texel.equal(0), () => {
      const transmittance = this.lutPass.transmittance.sample(
        float(OBSERVER_ALTITUDE),
        this.uSunDirection.y,
      );
      const tint = sun.y.lessThan(0).select(MOON_TINT, vec3(1));
      value.assign(transmittance.mul(tint));
    })
      .ElseIf(texel.equal(1), () => {
        Loop(HORIZON_SAMPLES, ({ i }) => {
          const azimuth = float(i).mul((2 * Math.PI) / HORIZON_SAMPLES);
          const x = azimuth.cos().mul(HORIZON_SPREAD);
          const z = azimuth.sin().mul(HORIZON_SPREAD);
          const ray = vec3(x, HORIZON_HEIGHT, z);
          value.addAssign(this.composeSky(origin, ray, vec3(0), float(0)));
        });
        value.divAssign(HORIZON_SAMPLES);
      })
      .ElseIf(texel.equal(2), () => {
        const visibility = this.sunlightThroughClouds(origin).toVar();
        Loop(CLOUD_SAMPLES, ({ i }) => {
          const angle = float(i).mul((2 * Math.PI) / CLOUD_SAMPLES);
          const offset = vec3(angle.cos(), 0, angle.sin()).mul(
            CLOUD_SAMPLE_SPREAD,
          );
          visibility.addAssign(this.sunlightThroughClouds(origin.add(offset)));
        });
        value.x.assign(visibility.div(CLOUD_SAMPLES + 1));
      })
      .Else(() => {
        const ray = directions.element(uint(texel.sub(SKY_SAMPLE_OFFSET)));
        value.assign(this.composeSky(origin, ray, vec3(0), float(0)));
      });
    return vec4(value, 1);
  });

  private composeSky = Fn<
    [...SkyRay, diskRadiance: Node<"vec3">, lightningFlash: Node<"float">],
    Node<"vec3">
  >(([origin, ray, diskRadiance, lightningFlash]) => {
    const { solarDirection: sun, moon, lutPass } = this;
    const upperSky = lutPass.skyView.sample(ray, sun).add(airglow(ray)).toVar();

    const groundShare = float(1).sub(smoothstep(-0.15, 0, ray.y));
    const background = mix(
      upperSky.add(diskRadiance),
      this.uGroundBounce.rgb.div(Math.PI),
      groundShare,
    );
    const isNight = sun.y.lessThan(-0.02);
    const lightDirection = isNight.select(moon, sun).toVar();
    const cloudEnergy = isNight.select(
      MOON_TINT.mul(moonVisibility(sun.y).mul(MOON_ENERGY)),
      vec3(SUN_ENERGY),
    );
    const cloud = this.clouds
      .sample(origin, ray, lightDirection, cloudEnergy, upperSky)
      .toVar();
    const flashGlow = vec3(
      LIGHTNING_COLOR.r,
      LIGHTNING_COLOR.g,
      LIGHTNING_COLOR.b,
    ).mul(lightningFlash.mul(LIGHTNING_CLOUD_GLOW));
    return mix(background, cloud.rgb.add(flashGlow), cloud.a);
  });
}

export const atmosphere = new Atmosphere();
