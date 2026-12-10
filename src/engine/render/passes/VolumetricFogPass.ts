import {
  HalfFloatType,
  MathUtils,
  Matrix4,
  Vector2,
  Vector3,
  type Camera,
} from "three";
import { Storage3DTexture, type ComputeNode, type Node } from "three/webgpu";
import {
  exp,
  float,
  Fn,
  getViewPosition,
  If,
  instanceIndex,
  log,
  Loop,
  mix,
  smoothstep,
  texture,
  texture3D,
  textureStore,
  uniform,
  uint,
  uvec2,
  uvec3,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { atmosphere } from "../atmosphere/Atmosphere";
import { timeOfDay } from "../../environment/TimeOfDay";
import { weatherState } from "../../environment/weatherState";
import { assets } from "../../assets/Assets";
import { stage } from "../Stage";
import { getReceiverLevel } from "../shadows/pages/ShadowClipmap";
import type { ShadowPass } from "../shadows/ShadowPass";
import type { DebugFolder } from "../../debug/DebugPanel";
import { renderDevice } from "../RenderDevice";

const GRID_WIDTH = 80;
const GRID_HEIGHT = 45;
const SLICE_COUNT = 48;
const COLUMN_COUNT = GRID_WIDTH * GRID_HEIGHT;
const FROXEL_COUNT = COLUMN_COUNT * SLICE_COUNT;
const NEAR_DISTANCE = 0.5;
const FAR_DISTANCE = 250;
const SLICE_GROWTH = Math.log(FAR_DISTANCE / NEAR_DISTANCE);
const MIST_RISE_START_HOUR = 3;
const MIST_RISE_END_HOUR = 5.5;
const MIST_CLEAR_START_HOUR = 7;
const MIST_CLEAR_END_HOUR = 9.5;
const MIST_TILE_METERS = 48;
const MIST_DRIFT_SCALE = 0.004;
const ANISOTROPY = 0.6;
const HISTORY_WEIGHT = 0.94;
const SEARCH_DISTANCE_SCALE = 4;
const JITTER_FRAMES = 64;
const JITTER_TEXEL_STRIDE = new Vector2(59, 97);
const JITTER_SLICE_STRIDE = vec2(17, 31);
const NOISE_TEXELS = 512;
const HUMID_HAZE_DENSITY = 0.0035;
const HAZE_HEIGHT = 60;

const getSliceDistance = Fn<[slice: Node<"float">], Node<"float">>(([slice]) =>
  exp(slice.div(SLICE_COUNT).mul(SLICE_GROWTH)).mul(NEAR_DISTANCE),
);

const getSliceCoordinate = Fn<[distance: Node<"float">], Node<"float">>(
  ([distance]) => {
    const relativeDistance = distance.max(NEAR_DISTANCE).div(NEAR_DISTANCE);
    return log(relativeDistance).div(SLICE_GROWTH);
  },
);

const getPhase = Fn<[cosTheta: Node<"float">], Node<"float">>(([cosTheta]) => {
  const g = ANISOTROPY;
  const falloff = float(1 + g * g)
    .sub(cosTheta.mul(2 * g))
    .pow(1.5);
  return float((1 - g * g) / (4 * Math.PI)).div(falloff);
});

const createVolume = () => {
  const volume = new Storage3DTexture(GRID_WIDTH, GRID_HEIGHT, SLICE_COUNT);
  volume.type = HalfFloatType;
  volume.generateMipmaps = false;
  return volume;
};

export class VolumetricFogPass {
  private readonly previousViewProjection = uniform(new Matrix4());
  private readonly previousCameraPosition = uniform(new Vector3());
  private readonly jitterOffset = uniform(new Vector2());
  private readonly historyWeight = uniform(0);
  private readonly mistOffset = uniform(new Vector3());
  private readonly fogAmount = uniform(0);
  private readonly hazeDensity = uniform(0.0037);
  private readonly weatherHaze = uniform(0);
  private readonly mistDensity = uniform(0);
  private readonly mistSettings = { morningDensity: 0.0115 };
  private readonly mistHeight = uniform(4.5);
  private readonly sunScattering = uniform(1.5);
  private readonly media = [createVolume(), createVolume()];
  private readonly integrated = createVolume();
  private readonly injections: ComputeNode[];
  private readonly integrations: ComputeNode[];
  private readonly viewProjection = new Matrix4();
  private readonly cameraPosition = new Vector3();
  private readonly mistDrift = new Vector2();
  private camera?: Camera;
  private jumpRevision = -1;
  private lastCloudCover = 0;
  private readonly projection = new Matrix4();
  private frame = 0;

  constructor(private readonly shadowPass: ShadowPass) {
    const [first, second] = this.media;
    this.injections = [
      this.createInjection(first, second),
      this.createInjection(second, first),
    ];
    this.integrations = [
      this.createIntegration(second),
      this.createIntegration(first),
    ];
    this.integrated.name = "Volumetric fog";
  }

  apply = Fn<[color: Node<"vec4">, uv: Node<"vec2">], Node<"vec4">>(
    ([color, uv]) => {
      const { sampler } = this.shadowPass;
      const depth = sampler.sampleDepth(uv).toVar();
      const receiver = sampler.getReceiver(uv, depth).toVar();
      const isSurface = depth.lessThan(1);
      const viewDistance = isSurface.select(receiver.w, FAR_DISTANCE);
      const fog = this.sampleFog(uv, viewDistance).toVar();
      const surface = color.rgb.mul(fog.a).add(fog.rgb);
      const ray = receiver.xyz.sub(stage.uCurrentCameraPosition).normalize();
      const phase = getPhase(ray.dot(atmosphere.uSunDirection));
      const opacity = float(1).sub(fog.a);
      const unshadowedSun = atmosphere.sunRadiance.g
        .mul(phase)
        .mul(this.sunScattering);
      const unshadowedFog = unshadowedSun
        .add(atmosphere.horizonFogColor.g)
        .mul(opacity);
      const blockedLight = unshadowedFog.sub(fog.g).max(0);
      const skyTransmission = float(1).div(blockedLight.add(1));
      const sky = color.rgb.mul(skyTransmission);
      const fogged = vec4(isSurface.select(surface, sky), color.a);
      return mix(color, fogged, this.fogAmount);
    },
  );

  sampleFog = Fn<[uv: Node<"vec2">, distance: Node<"float">], Node<"vec4">>(
    ([uv, distance]) => {
      const slice = getSliceCoordinate(distance).sub(0.5 / SLICE_COUNT);
      const coordinate = vec3(uv, slice);
      return texture3D(this.integrated, coordinate).level(float(0));
    },
  );

  render() {
    const camera = stage.currentCamera;
    const isPlayerCamera = camera === stage.mainCamera;
    this.fogAmount.value = isPlayerCamera ? 1 : 0;
    if (!isPlayerCamera) {
      this.camera = undefined;
      return;
    }

    const { jumpRevision } = timeOfDay;
    const { cloudCover } = weatherState;
    const isSameView =
      camera === this.camera &&
      camera.projectionMatrix.equals(this.projection) &&
      this.cameraPosition.distanceToSquared(
        stage.uCurrentCameraPosition.value,
      ) < 144 &&
      jumpRevision === this.jumpRevision &&
      Math.abs(cloudCover - this.lastCloudCover) < 0.1;
    this.camera = camera;
    this.jumpRevision = jumpRevision;
    this.lastCloudCover = cloudCover;
    this.projection.copy(camera.projectionMatrix);
    this.historyWeight.value = isSameView ? HISTORY_WEIGHT : 0;

    this.previousViewProjection.value.copy(this.viewProjection);
    this.previousCameraPosition.value.copy(this.cameraPosition);
    this.cameraPosition.copy(stage.uCurrentCameraPosition.value);
    this.viewProjection.copy(stage.uMainCameraViewProjection.value);
    this.frame = (this.frame + 1) % JITTER_FRAMES;
    this.jitterOffset.value
      .copy(JITTER_TEXEL_STRIDE)
      .multiplyScalar(this.frame);

    const parity = this.frame % 2;
    renderDevice.renderer.compute([
      this.injections[parity],
      this.integrations[parity],
    ]);
  }

  update(delta: number) {
    const { cloudCover, cloudSpeed } = weatherState;
    const drift = cloudSpeed * delta * MIST_DRIFT_SCALE;
    this.mistDrift.x = (this.mistDrift.x + drift) % 1;
    this.mistDrift.y = (this.mistDrift.y + drift * 0.6) % 1;
    this.mistOffset.value.set(this.mistDrift.x, 0, this.mistDrift.y);
    const morningMist = getMorningMist(timeOfDay.hour);
    this.mistDensity.value = this.mistSettings.morningDensity * morningMist;
    this.weatherHaze.value = cloudCover * cloudCover * HUMID_HAZE_DENSITY;
  }

  addBindings(folder: DebugFolder) {
    folder.addBinding(this.hazeDensity, "value", {
      label: "Haze density",
      min: 0,
      max: 0.03,
      step: 0.0005,
    });
    folder.addBinding(this.mistSettings, "morningDensity", {
      label: "Morning mist",
      min: 0,
      max: 0.05,
      step: 0.0005,
    });
    folder.addBinding(this.mistHeight, "value", {
      label: "Mist height",
      min: 0.5,
      max: 20,
      step: 0.5,
    });
    folder.addBinding(this.sunScattering, "value", {
      label: "Sun scattering",
      min: 0,
      max: 3,
      step: 0.05,
    });
  }

  private getRayDirection = Fn<[uv: Node<"vec2">], Node<"vec3">>(([uv]) => {
    const projectionInverse = stage.uCurrentCameraProjectionInverse;
    const viewPoint = getViewPosition(uv, float(0.5), projectionInverse);
    const viewDirection = vec4(viewPoint.normalize(), 0);
    const worldDirection = stage.uCurrentCameraWorldMatrix.mul(viewDirection);
    return worldDirection.xyz.normalize();
  });

  private sampleMedium = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const height = position.y.max(0);
      const haze = this.hazeDensity
        .add(this.weatherHaze)
        .mul(exp(height.div(-HAZE_HEIGHT)));
      const density = haze.toVar();
      If(
        this.mistDensity
          .greaterThan(0)
          .and(height.lessThan(this.mistHeight.mul(6))),
        () => {
          const volumeNoise = texture3D(assets.resources.volumeNoise);
          const noiseCoordinate = position
            .div(MIST_TILE_METERS)
            .add(this.mistOffset);
          const billows = volumeNoise.sample(noiseCoordinate).level(float(0)).r;
          const mistShape = smoothstep(0.35, 0.8, billows);
          const heightFade = exp(height.div(this.mistHeight.negate()));
          density.addAssign(mistShape.mul(heightFade).mul(this.mistDensity));
        },
      );
      return density;
    },
  );

  private createInjection(history: Storage3DTexture, target: Storage3DTexture) {
    const injection = Fn(() => {
      const index = instanceIndex.toVar();
      const x = index.mod(GRID_WIDTH);
      const y = index.div(GRID_WIDTH).mod(GRID_HEIGHT);
      const z = index.div(COLUMN_COUNT);
      const froxel = uvec3(x, y, z).toVar();
      const uv = vec2(x, y).add(0.5).div(vec2(GRID_WIDTH, GRID_HEIGHT));

      const sliceStride = JITTER_SLICE_STRIDE.mul(float(z));
      const jitterCoordinate = vec2(x, y)
        .add(this.jitterOffset)
        .add(sliceStride);
      const jitterTexel = uvec2(jitterCoordinate).mod(NOISE_TEXELS);
      const noise = texture(assets.resources.noise);
      const jitter = noise.load(jitterTexel).b;
      const distance = getSliceDistance(float(z).add(jitter)).toVar();
      const centerDistance = getSliceDistance(float(z).add(0.5)).toVar();
      const rayDirection = this.getRayDirection(uv).toVar();
      const position = stage.uCurrentCameraPosition
        .add(rayDirection.mul(distance))
        .toVar();

      const density = this.sampleMedium(position).toVar();
      const sunLight = vec3(0).toVar();
      If(
        atmosphere.sunIntensity
          .greaterThan(0)
          .and(density.greaterThan(0.00005)),
        () => {
          const searchDistance = centerDistance.mul(SEARCH_DISTANCE_SCALE);
          const level = getReceiverLevel(searchDistance);
          const shadow = this.shadowPass.sampler.sampleSunVisibility(
            position,
            level,
          );
          const clouds = atmosphere.sunlightThroughClouds(position);
          const cosTheta = rayDirection.dot(atmosphere.uSunDirection);
          const phase = getPhase(cosTheta);
          const visibleSun = phase.mul(shadow).mul(clouds);
          const sunRadiance = atmosphere.sunRadiance.mul(visibleSun);
          sunLight.assign(sunRadiance.mul(this.sunScattering));
        },
      );
      const ambient = atmosphere.horizonFogColor.rgb;
      const scattering = ambient.add(sunLight).mul(density);
      const medium = vec4(scattering, density);

      const centerOffset = rayDirection.mul(centerDistance);
      const center = stage.uCurrentCameraPosition.add(centerOffset);
      const previousClip = this.previousViewProjection.mul(vec4(center, 1));
      const previousNdc = previousClip.xy.div(previousClip.w);
      const previousUv = previousNdc.mul(vec2(0.5, -0.5)).add(0.5);
      const previousDistance = center.sub(this.previousCameraPosition).length();
      const previousSlice = getSliceCoordinate(previousDistance);
      const previousCoordinate = vec3(previousUv, previousSlice).toVar();
      const lowest = previousCoordinate.x.min(previousCoordinate.y);
      const highest = previousCoordinate.x.max(previousCoordinate.y);
      const isOnScreen = lowest
        .greaterThanEqual(0)
        .and(highest.lessThanEqual(1));
      const isInVolume = previousSlice.lessThanEqual(1);
      const isInFront = previousClip.w.greaterThan(0);
      const isHistoryValid = isOnScreen.and(isInVolume).and(isInFront);
      const historyWeight = isHistoryValid.select(this.historyWeight, 0);
      const historyVolume = texture3D(history);
      const previous = historyVolume.sample(previousCoordinate).level(float(0));
      const blended = mix(medium, previous, historyWeight);
      textureStore(target, froxel, blended).toWriteOnly();
    })().compute(FROXEL_COUNT);
    injection.name = "Volumetric fog injection";
    return injection;
  }

  private createIntegration(medium: Storage3DTexture) {
    const integration = Fn(() => {
      const index = instanceIndex.toVar();
      const x = index.mod(GRID_WIDTH);
      const y = index.div(GRID_WIDTH);
      const mediumVolume = texture3D(medium);
      const scattering = vec3(0).toVar();
      const transmittance = float(1).toVar();
      Loop(
        { start: uint(0), end: uint(SLICE_COUNT), type: "uint" },
        ({ i }) => {
          const froxel = uvec3(x, y, i).toVar();
          const sample = mediumVolume.load(froxel).toVar();
          const near = getSliceDistance(float(i));
          const length = near.mul(Math.exp(SLICE_GROWTH / SLICE_COUNT) - 1);
          const opticalDepth = length.mul(sample.a);
          const sliceTransmittance = exp(opticalDepth.negate());
          const integral = opticalDepth
            .lessThan(1e-3)
            .select(
              length.mul(float(1).sub(opticalDepth.mul(0.5))),
              float(1).sub(sliceTransmittance).div(sample.a.max(1e-8)),
            );
          const sliceScattering = sample.rgb.mul(integral);
          scattering.addAssign(sliceScattering.mul(transmittance));
          transmittance.mulAssign(sliceTransmittance);
          const result = vec4(scattering, transmittance);
          textureStore(this.integrated, froxel, result).toWriteOnly();
        },
      );
    })().compute(COLUMN_COUNT);
    integration.name = "Volumetric fog integration";
    return integration;
  }
}

const getMorningMist = (hour: number) => {
  const rise = MathUtils.smoothstep(
    hour,
    MIST_RISE_START_HOUR,
    MIST_RISE_END_HOUR,
  );
  const clear = MathUtils.smoothstep(
    hour,
    MIST_CLEAR_START_HOUR,
    MIST_CLEAR_END_HOUR,
  );
  return rise * (1 - clear);
};
