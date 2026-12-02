import {
  BackSide,
  NoBlending,
  BoxGeometry,
  CubeCamera,
  DataTexture,
  HalfFloatType,
  MathUtils,
  Mesh,
  PerspectiveCamera,
  RepeatWrapping,
  Scene,
  Vector2,
  Vector3,
  type Texture,
} from "three";
import {
  equirectUV,
  float,
  Fn,
  If,
  luminance,
  mix,
  normalWorldGeometry,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  uniformCubeTexture,
  vec2,
  vec3,
} from "three/tsl";
import {
  CubeRenderTarget,
  MeshBasicNodeMaterial,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
import type { AtmospherePass } from "../../atmosphere/AtmospherePass";
import { config as atmosphereConfig } from "../../atmosphere/atmosphereConfig";
import type { Assets } from "../../assets/Assets";
import type { DebugFolder } from "../../debug/DebugPanel";
import { gameTime } from "../../time/gameTime";
import {
  CLOUD_DRIFT_DIRECTION,
  type Environment,
} from "../../world/Environment";
import { projectCloudLayer, type CloudShadowPass } from "./CloudShadowPass";

const FACE_SIZE = 128;
const FACE_COUNT = 6;
const REFRESH_INTERVAL_MS = 200;
const { SUN_ILLUMINANCE, MOON_LIGHT_COLOR } = atmosphereConfig;
const CLOUD_AMBIENT_ELEVATION = 0.1;
const CLOUD_SHADE_TINT = vec3(0.72, 0.6, 0.76);
const OVERCAST_ONSET_COVER = 0.5;
const HEAVY_RATE_IN_MILLIMETERS_PER_HOUR = 50;
const RAIN_DARKENING = 0.45;
const HORIZON_FADE = 0.12;
const MOON_DISC_COLOR = vec3(MOON_LIGHT_COLOR);
const DISC_RADIUS_IN_DEGREES = 0.45;
const DISC_EDGE_IN_DEGREES = 0.04;
const DISC_INNER_COSINE = Math.cos(
  MathUtils.degToRad(DISC_RADIUS_IN_DEGREES - DISC_EDGE_IN_DEGREES),
);
const DISC_OUTER_COSINE = Math.cos(
  MathUtils.degToRad(DISC_RADIUS_IN_DEGREES + DISC_EDGE_IN_DEGREES),
);
const LIMB_DARKENING = 0.45;
const SUN_DISC = 3;
const SUN_RIM_SHARPNESS = 3000;
const SUN_RIM = 0.5;
const MOON_DISC = 1.4;
const MOON_RIM_SHARPNESS = 4000;
const MOON_RIM = 0.25;
const DISC_HORIZON_FADE = 0.01;
const STAR_WIDTH = 256;
const STAR_HEIGHT = 128;
const STAR_COUNT = 1400;
const STAR_FIELD_SIZE = vec2(STAR_WIDTH, STAR_HEIGHT);
const STAR_COOL_TINT = vec3(0.76, 0.92, 1);
const STAR_WARM_TINT = vec3(1, 0.92, 0.7);
const STAR_BRIGHTNESS = 0.24;
const METEOR_DURATION_SECONDS = 1.2;
const METEOR_FIRST_DELAY_SECONDS = 15;
const METEOR_INTERVAL_SECONDS = 50;
const HIGH_CLOUD_HEIGHT_IN_METERS = 2400;
const HIGH_CLOUD_LIGHT_REACH_IN_METERS = 480;
const HIGH_CLOUD_LONG_SCALE_IN_METERS = 14_000;
const HIGH_CLOUD_CROSS_SCALE_IN_METERS = 2400;
const HIGH_CLOUD_DRIFT_MULTIPLIER = 2;
const HIGH_CLOUD_OPACITY = 0.55;
const HIGH_CLOUD_EDGE_SOFTNESS = 0.22;
const HIGH_CLOUD_CLEAR_THRESHOLD = 0.85;
const HIGH_CLOUD_OVERCAST_THRESHOLD = 0.45;
const LIGHT_CONTRAST = 2;
const CLOUD_SUN_RESPONSE = 0.25;
const HIGH_CLOUD_ALONG = vec2(CLOUD_DRIFT_DIRECTION.x, CLOUD_DRIFT_DIRECTION.y);
const HIGH_CLOUD_ACROSS = vec2(
  -CLOUD_DRIFT_DIRECTION.y,
  CLOUD_DRIFT_DIRECTION.x,
);

export class SkyPass {
  private renderer: WebGPURenderer;
  private environment: Environment;
  private atmosphere: AtmospherePass;
  private cloudShadow: CloudShadowPass;
  private mainScene: Scene;
  private scene = new Scene();
  private skyTarget = createSkyTarget("Sky");
  private previousTarget = createSkyTarget("Sky previous");
  private stagingTarget = createSkyTarget("Sky staging");
  private cubeCamera = new CubeCamera(0.001, 10, this.stagingTarget);
  private skyViewSnapshot;
  private uCameraPosition = uniform(new Vector3());
  private uSkyViewRadius = uniform(0);
  private uSunDirection = uniform(new Vector3());
  private uCloudTravel = uniform(new Vector2());
  private uCloudHeight = uniform(0);
  private uCloudEvolution = uniform(0);
  private uLowCloudSun = uniform(new Vector3());
  private uHighCloudSun = uniform(new Vector3());
  private uVisibleSunDirection = uniform(new Vector3());
  private uVisibleSunTransmittance = uniform(new Vector3());
  private uPreviousStarShare = uniform(0);
  private uSkyBlend = uniform(1);
  private publishedAt = -Infinity;
  private uOvercast = uniform(0);
  private uClearShare = uniform(1);
  private uBrightness = uniform(1);
  private uHighCloudThreshold = uniform(1);
  private uCloudCover = uniform(0);
  private stars = createStarTexture();
  private uStarShare = uniform(0);
  private starShareSnapshot = 0;
  private uMeteorStart = uniform(new Vector3(1, 0, 0));
  private uMeteorEnd = uniform(new Vector3(1, 0, 0));
  private uMeteorPhase = uniform(0);
  private uMeteorBrightness = uniform(0);
  private meteorStartedAt = -Infinity;
  private nextMeteorAt = -Infinity;
  private meteorCount = 0;
  private background = { isVisible: false };
  private backgroundNode: Node<"vec3">;
  private lastRenderTime = -Infinity;
  private nextFace = 0;
  private hasSky = false;
  private textureNode = uniformCubeTexture(this.skyTarget.texture);
  private previousTextureNode = uniformCubeTexture(this.previousTarget.texture);

  readonly sampleSky = Fn<[direction: Node<"vec3">], Node<"vec4">>(
    ([direction]) =>
      mix(
        this.previousTextureNode.sample(direction),
        this.textureNode.sample(direction),
        this.uSkyBlend,
      ),
  );

  constructor(
    renderer: WebGPURenderer,
    environment: Environment,
    atmosphere: AtmospherePass,
    cloudShadow: CloudShadowPass,
    assets: Assets,
    mainScene: Scene,
  ) {
    this.renderer = renderer;
    this.environment = environment;
    this.atmosphere = atmosphere;
    this.cloudShadow = cloudShadow;
    this.mainScene = mainScene;
    this.skyViewSnapshot = atmosphere.createSkyViewSnapshot();
    this.backgroundNode = this.createBackground();
    const box = new BoxGeometry(2, 2, 2);
    const material = this.createMaterial(assets);
    this.scene.add(new Mesh(box, material));
    this.createCloudCards();
  }

  render(viewCamera: PerspectiveCamera) {
    this.updateMeteor();
    this.uVisibleSunDirection.value.copy(this.environment.sunDirection);
    this.uVisibleSunTransmittance.value.copy(this.atmosphere.sunTransmittance);
    const now = performance.now();
    this.uSkyBlend.value = Math.min(
      (now - this.publishedAt) / REFRESH_INTERVAL_MS,
      1,
    );
    if (this.nextFace === FACE_COUNT) {
      if (this.uSkyBlend.value === 1) this.publishSky(now);
      return;
    }
    if (this.nextFace === 0) {
      if (now - this.lastRenderTime < REFRESH_INTERVAL_MS) return;
      this.lastRenderTime = now;
      this.captureSky(viewCamera);
    }
    if (!this.hasSky) {
      this.cubeCamera.update(this.renderer, this.scene);
      this.publishSky(now);
      return;
    }
    this.renderFace(this.nextFace);
    this.nextFace++;
    if (this.nextFace === FACE_COUNT && this.uSkyBlend.value === 1)
      this.publishSky(now);
  }

  private renderFace(face: number) {
    const { renderer } = this;
    const camera = this.cubeCamera.children[face];
    if (!(camera instanceof PerspectiveCamera))
      throw new Error("Missing sky cubemap face camera");
    const previousTarget = renderer.getRenderTarget();
    const previousFace = renderer.getActiveCubeFace();
    const previousMipmap = renderer.getActiveMipmapLevel();
    const isXrEnabled = renderer.xr.enabled;
    renderer.xr.enabled = false;
    try {
      renderer.setRenderTarget(this.stagingTarget, face);
      renderer.render(this.scene, camera);
    } finally {
      renderer.setRenderTarget(previousTarget, previousFace, previousMipmap);
      renderer.xr.enabled = isXrEnabled;
    }
  }

  private publishSky(now: number) {
    // keep both published cubes intact while the next six faces are captured
    const { skyTarget, stagingTarget, previousTarget, hasSky } = this;
    this.uPreviousStarShare.value = this.uStarShare.value;
    this.previousTarget = skyTarget;
    this.skyTarget = stagingTarget;
    this.stagingTarget = previousTarget;
    this.textureNode.value = this.skyTarget.texture;
    this.previousTextureNode.value = hasSky
      ? skyTarget.texture
      : this.skyTarget.texture;
    this.uStarShare.value = this.starShareSnapshot;
    if (!hasSky) {
      this.uPreviousStarShare.value = this.uStarShare.value;
    }
    this.publishedAt = now;
    this.uSkyBlend.value = hasSky ? 0 : 1;
    this.nextFace = 0;
    this.hasSky = true;
  }

  debugSky(folder: DebugFolder) {
    const background = folder.addFolder({
      title: "Background",
      expanded: false,
    });
    background
      .addBinding(this.background, "isVisible", { label: "Enabled" })
      .on("change", this.syncBackground);
  }

  private syncBackground = () => {
    this.mainScene.backgroundNode = null;
    if (this.background.isVisible)
      this.mainScene.backgroundNode = this.backgroundNode;
  };

  private captureSky(viewCamera: PerspectiveCamera) {
    const {
      sunDirection,
      cloudCover,
      precipitationRate,
      uCloudHeight,
      uCloudTravel,
    } = this.environment;
    this.uSkyViewRadius.value = this.atmosphere.captureSkyView(
      this.skyViewSnapshot,
    );
    viewCamera.getWorldPosition(this.uCameraPosition.value);
    this.uSunDirection.value.copy(sunDirection);
    this.uCloudHeight.value = uCloudHeight.value;
    this.uCloudTravel.value.copy(uCloudTravel.value);
    this.uCloudEvolution.value = gameTime.value;
    this.cloudShadow.captureCards(
      this.uCameraPosition.value,
      uCloudTravel.value,
    );
    this.atmosphere.sunTransmittanceAtHeight(
      uCloudHeight.value,
      this.uLowCloudSun.value,
    );
    this.atmosphere.sunTransmittanceAtHeight(
      HIGH_CLOUD_HEIGHT_IN_METERS,
      this.uHighCloudSun.value,
    );
    const overcast = MathUtils.smoothstep(cloudCover, OVERCAST_ONSET_COVER, 1);
    const rateShare = precipitationRate / HEAVY_RATE_IN_MILLIMETERS_PER_HOUR;
    const rainShare = Math.min(rateShare, 1);
    this.uOvercast.value = overcast;
    this.uClearShare.value = 1 - overcast;
    this.starShareSnapshot =
      this.environment.uNightShare.value * (1 - cloudCover);
    this.uBrightness.value = 1 - RAIN_DARKENING * rainShare;
    this.uHighCloudThreshold.value = MathUtils.lerp(
      HIGH_CLOUD_CLEAR_THRESHOLD,
      HIGH_CLOUD_OVERCAST_THRESHOLD,
      cloudCover,
    );
    this.uCloudCover.value = cloudCover;
  }

  readonly sampleCelestialLight = Fn<
    [direction: Node<"vec3">, clearSky: Node<"float">],
    Node<"vec3">
  >(([direction, clearSky]) => {
    const light = vec3(0).toVar();
    const aboveHorizon = smoothstep(0, HORIZON_FADE, direction.y);
    const starShare = mix(
      this.uPreviousStarShare,
      this.uStarShare,
      this.uSkyBlend,
    );
    const visibility = clearSky.mul(aboveHorizon).mul(starShare).toVar();
    If(visibility.greaterThan(0), () => {
      const starUv = equirectUV(direction);
      const star = texture(this.stars, starUv, 0);
      const localUv = starUv.mul(STAR_FIELD_SIZE).fract();
      const longitudeScale = float(1)
        .sub(direction.y.mul(direction.y))
        .max(0)
        .sqrt()
        .max(0.45);
      const offset = localUv.sub(star.rg).mul(vec2(longitudeScale, 1));
      const radius = mix(0.035, 0.09, star.b);
      const profile = float(1).sub(
        smoothstep(radius.mul(0.3), radius, offset.length()),
      );
      const stars = mix(STAR_COOL_TINT, STAR_WARM_TINT, star.a)
        .mul(profile)
        .mul(star.b);
      const meteor = this.sampleShootingStar(direction);
      light.assign(
        stars
          .mul(STAR_BRIGHTNESS)
          .add(MOON_DISC_COLOR.mul(meteor))
          .mul(visibility),
      );
    });
    return light;
  });

  private updateMeteor() {
    const now = gameTime.value;
    if (this.environment.uNightShare.value < 0.5) {
      this.nextMeteorAt = -Infinity;
      this.meteorStartedAt = -Infinity;
      this.uMeteorBrightness.value = 0;
      return;
    }

    if (this.nextMeteorAt === -Infinity)
      this.nextMeteorAt = now + METEOR_FIRST_DELAY_SECONDS;
    if (now >= this.nextMeteorAt) {
      const seed = this.meteorCount++ * 3 + (STAR_COUNT + 1) * 6;
      const azimuth = randomUnit(seed) * Math.PI * 2;
      const rise = 0.25 + 0.45 * randomUnit(seed + 1);
      this.uMeteorStart.value
        .set(Math.cos(azimuth), rise, Math.sin(azimuth))
        .normalize();
      const { x, y, z } = this.uMeteorStart.value;
      this.uMeteorEnd.value
        .set(x - z * 0.27, y - 0.12, z + x * 0.27)
        .normalize();
      this.meteorStartedAt = now;
      this.nextMeteorAt =
        now + METEOR_INTERVAL_SECONDS * (0.7 + randomUnit(seed + 2));
    }

    const progress = (now - this.meteorStartedAt) / METEOR_DURATION_SECONDS;
    this.uMeteorPhase.value = Math.min(progress, 1);
    this.uMeteorBrightness.value =
      progress < 1 ? Math.sin(progress * Math.PI) : 0;
  }

  private sampleShootingStar = Fn<[direction: Node<"vec3">], Node<"float">>(
    ([direction]) => {
      const light = float(0).toVar();
      If(this.uMeteorBrightness.greaterThan(0), () => {
        const head = mix(
          this.uMeteorStart,
          this.uMeteorEnd,
          this.uMeteorPhase,
        ).normalize();
        const tailPhase = this.uMeteorPhase.sub(0.34).max(0);
        const tail = mix(this.uMeteorStart, this.uMeteorEnd, tailPhase)
          .normalize()
          .toVar();
        const span = head.sub(tail).toVar();
        const fromTail = direction.sub(tail);
        const along = fromTail
          .dot(span)
          .div(span.dot(span).max(1e-8))
          .clamp()
          .toVar();
        const sightline = tail.add(span.mul(along)).normalize();
        const distance = direction.sub(sightline);
        const width = float(1).sub(
          smoothstep(0.000001, 0.000025, distance.dot(distance)),
        );
        light.assign(
          width.mul(along.mul(along)).mul(this.uMeteorBrightness).mul(0.8),
        );
      });
      return light;
    },
  );

  // discs live only in the background so reflections get the sun from the light's own highlight
  private createBackground() {
    const direction = normalWorldGeometry.normalize();
    const sky = this.sampleSky(direction);
    const clearSky = sky.a;
    const aboveHorizon = smoothstep(
      -DISC_HORIZON_FADE,
      DISC_HORIZON_FADE,
      direction.y,
    );
    const visibility = clearSky.mul(aboveHorizon);
    const towardSun = this.uVisibleSunDirection.normalize();
    const towardMoon = towardSun.negate();
    const sunDisc = computeDisc(direction, towardSun, SUN_RIM_SHARPNESS);
    const moonDisc = computeDisc(direction, towardMoon, MOON_RIM_SHARPNESS);
    const sunGlow = sunDisc.x.mul(SUN_DISC).add(sunDisc.y.mul(SUN_RIM));
    const moonGlow = moonDisc.x.mul(MOON_DISC).add(moonDisc.y.mul(MOON_RIM));
    const sunLight = this.uVisibleSunTransmittance
      .mul(sunGlow)
      .mul(SUN_ILLUMINANCE);
    const moonLight = MOON_DISC_COLOR.mul(moonGlow);
    const discLight = sunLight.add(moonLight).mul(visibility);
    return sky.rgb
      .add(discLight)
      .add(this.sampleCelestialLight(direction, clearSky));
  }

  private createCloudCards() {
    const { mesh, material, direction, density } = this.cloudShadow.createCards(
      this.uCameraPosition,
      this.uCloudHeight,
      this.uCloudEvolution,
    );
    const ambientDirection = vec3(direction.x, 0.4, direction.z).normalize();
    const ambient = this.atmosphere
      .sampleSkyView(
        ambientDirection,
        this.skyViewSnapshot,
        this.uSunDirection,
        this.uSkyViewRadius,
      )
      .mul(SUN_ILLUMINANCE);
    const transmission = density.mul(-1.5).exp();
    const forward = direction.dot(this.uSunDirection).max(0).pow(12);
    const lighting = transmission.mul(forward.add(0.45)).add(0.35);
    const sunlight = this.uLowCloudSun
      .mul(this.uClearShare)
      .mul(SUN_ILLUMINANCE * CLOUD_SUN_RESPONSE);
    const color = ambient
      .mul(mix(1, 0.8, smoothstep(0.15, 0.85, density)))
      .add(sunlight.mul(lighting));
    const haze = float(1)
      .sub(smoothstep(0.06, 0.25, direction.y))
      .mul(0.65);
    const sky = this.atmosphere
      .sampleSkyView(
        direction,
        this.skyViewSnapshot,
        this.uSunDirection,
        this.uSkyViewRadius,
      )
      .mul(SUN_ILLUMINANCE);
    const clouded = mix(color, sky, haze);

    material.colorNode = mix(
      clouded,
      vec3(luminance(clouded)),
      this.uOvercast,
    ).mul(this.uBrightness);
    this.scene.add(mesh);
  }

  private createMaterial(assets: Assets) {
    const material = new MeshBasicNodeMaterial();
    // alpha carries the clear sky share so the background can hide discs behind clouds
    material.transparent = true;
    material.blending = NoBlending;
    material.side = BackSide;
    material.depthTest = false;
    material.depthWrite = false;
    const { noiseAtlas } = assets.resources;
    const {
      atmosphere,
      skyViewSnapshot,
      uSkyViewRadius,
      uClearShare,
      uHighCloudThreshold,
      uCloudTravel,
      uCameraPosition,
      uSunDirection,
    } = this;

    const direction = positionLocal.normalize();
    const up = direction.y;
    const atmosphereLight = atmosphere.sampleSkyView(
      direction,
      skyViewSnapshot,
      uSunDirection,
      uSkyViewRadius,
    );
    const sky = atmosphereLight.mul(SUN_ILLUMINANCE);
    const aboveHorizon = smoothstep(0, HORIZON_FADE, up);

    const ambientDirection = vec3(
      direction.x,
      CLOUD_AMBIENT_ELEVATION,
      direction.z,
    ).normalize();
    const ambientSky = atmosphere.sampleSkyView(
      ambientDirection,
      skyViewSnapshot,
      uSunDirection,
      uSkyViewRadius,
    );
    const cloudAmbient = ambientSky.mul(SUN_ILLUMINANCE);
    const highCloudHeight = float(HIGH_CLOUD_HEIGHT_IN_METERS);
    const highCloudXZ = projectCloudLayer(
      uCameraPosition,
      direction,
      highCloudHeight,
    );
    const highCloudField = highCloudXZ.sub(
      uCloudTravel.mul(HIGH_CLOUD_DRIFT_MULTIPLIER),
    );
    const highDensity = sampleHighCloudDensity(noiseAtlas, highCloudField);
    const sunwardHighDensity = sampleHighCloudDensity(
      noiseAtlas,
      highCloudField.add(
        uSunDirection.xz.mul(HIGH_CLOUD_LIGHT_REACH_IN_METERS),
      ),
    );
    const highCover = smoothstep(
      uHighCloudThreshold,
      uHighCloudThreshold.add(HIGH_CLOUD_EDGE_SOFTNESS),
      highDensity,
    );
    const highAlpha = highCover
      .mul(aboveHorizon)
      .mul(this.uCloudCover.mul(2).clamp())
      .mul(HIGH_CLOUD_OPACITY)
      .mul(float(uCameraPosition.y.lessThan(highCloudHeight)));
    const highColor = paintCloud(
      cloudAmbient,
      this.uHighCloudSun.mul(uClearShare),
      highDensity,
      sunwardHighDensity,
    );
    const highClouded = mix(sky, highColor, highAlpha);
    const clouded = highClouded;

    const cloudedLuminance = luminance(clouded);
    const grey = vec3(cloudedLuminance);
    const weathered = mix(clouded, grey, this.uOvercast);
    material.colorNode = weathered.mul(this.uBrightness);
    material.opacityNode = float(1).sub(highAlpha);
    return material;
  }
}

const randomUnit = (seed: number) => {
  let value = Math.imul(seed ^ (seed >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  return ((value ^ (value >>> 16)) >>> 0) / 0x100000000;
};

const createStarTexture = () => {
  const pixels = new Uint8Array(STAR_WIDTH * STAR_HEIGHT * 4);
  for (let star = 0; star < STAR_COUNT; star++) {
    const seed = (star + 1) * 6;
    const longitude = randomUnit(seed);
    const elevation = Math.asin(randomUnit(seed + 1));
    const x = Math.floor(longitude * STAR_WIDTH);
    const y = Math.floor((elevation / Math.PI + 0.5) * STAR_HEIGHT);
    const index = (y * STAR_WIDTH + x) * 4;
    const brightness = Math.round(
      (0.12 + 0.88 * randomUnit(seed + 2) ** 3) * 255,
    );
    if (pixels[index + 2] >= brightness) continue;
    // keep the largest star inside its cell even near the poles
    pixels[index] = Math.round((0.23 + 0.54 * randomUnit(seed + 3)) * 255);
    pixels[index + 1] = Math.round((0.23 + 0.54 * randomUnit(seed + 4)) * 255);
    pixels[index + 2] = brightness;
    pixels[index + 3] = Math.round(randomUnit(seed + 5) * 255);
  }
  const starTexture = new DataTexture(pixels, STAR_WIDTH, STAR_HEIGHT);
  starTexture.name = "Night stars";
  starTexture.wrapS = RepeatWrapping;
  starTexture.needsUpdate = true;
  return starTexture;
};

const createSkyTarget = (name: string) => {
  const target = new CubeRenderTarget(FACE_SIZE, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  target.texture.name = name;
  return target;
};

const sampleHighCloudDensity = (
  noiseAtlas: Texture,
  position: Node<"vec2">,
) => {
  const u = position.dot(HIGH_CLOUD_ALONG).div(HIGH_CLOUD_LONG_SCALE_IN_METERS);
  const v = position
    .dot(HIGH_CLOUD_ACROSS)
    .div(HIGH_CLOUD_CROSS_SCALE_IN_METERS);
  return texture(noiseAtlas, vec2(u, v)).g;
};

const paintCloud = (
  ambient: Node<"vec3">,
  sunlight: Node<"vec3">,
  density: Node<"float">,
  sunwardDensity: Node<"float">,
) => {
  const sunwardEdge = density.sub(sunwardDensity);
  const sunFacing = sunwardEdge.mul(LIGHT_CONTRAST).add(0.5);
  const litShare = smoothstep(0, 1, sunFacing);
  const shade = ambient.mul(CLOUD_SHADE_TINT);
  const lit = ambient.add(sunlight.mul(SUN_ILLUMINANCE * CLOUD_SUN_RESPONSE));
  return mix(shade, lit, litShare);
};

// x -> disc with a darker limb, y -> soft rim around it
const computeDisc = (
  direction: Node<"vec3">,
  towardBody: Node<"vec3">,
  rimSharpness: number,
) => {
  const alignment = direction.dot(towardBody);
  const disc = smoothstep(DISC_OUTER_COSINE, DISC_INNER_COSINE, alignment);
  const edgeDistance = float(1)
    .sub(alignment)
    .div(1 - DISC_OUTER_COSINE);
  const centerShare = float(1).sub(edgeDistance).max(0).sqrt();
  const limb = mix(LIMB_DARKENING, 1, centerShare);
  const rim = alignment.max(0).pow(rimSharpness);
  return vec2(disc.mul(limb), rim);
};
