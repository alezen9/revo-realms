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

const GRID_WIDTH = 160;
const GRID_HEIGHT = 90;
const SLICE_COUNT = 64;
const COLUMN_COUNT = GRID_WIDTH * GRID_HEIGHT;
const FROXEL_COUNT = COLUMN_COUNT * SLICE_COUNT;
const NEAR_DISTANCE = 0.5;
const FAR_DISTANCE = 1000;
const SLICE_GROWTH = Math.log(FAR_DISTANCE / NEAR_DISTANCE);
const MIST_RISE_START_HOUR = 3;
const MIST_RISE_END_HOUR = 5.5;
const MIST_CLEAR_START_HOUR = 7;
const MIST_CLEAR_END_HOUR = 9.5;
const MIST_TILE_METERS = 48;
const MIST_DRIFT_SCALE = 0.004;
const ANISOTROPY = 0.6;
const HISTORY_WEIGHT = 0.9;
const SEARCH_DISTANCE_SCALE = 4;
const JITTER_FRAMES = 64;
const JITTER_TEXEL_STRIDE = new Vector2(59, 97);
const JITTER_SLICE_STRIDE = vec2(17, 31);
const NOISE_TEXELS = 512;
const MIN_EXTINCTION = 1e-6;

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
  private readonly projectionInverse = uniform(new Matrix4());
  private readonly cameraWorld = uniform(new Matrix4());
  private readonly cameraPosition = uniform(new Vector3());
  private readonly previousViewProjection = uniform(new Matrix4());
  private readonly previousCameraPosition = uniform(new Vector3());
  private readonly jitterOffset = uniform(new Vector2());
  private readonly historyWeight = uniform(0);
  private readonly mistOffset = uniform(new Vector3());
  private readonly fogAmount = uniform(0);
  private readonly hazeDensity = uniform(0.005);
  private readonly mistDensity = uniform(0);
  private readonly mistSettings = { morningDensity: 0.015 };
  private readonly mistHeight = uniform(4);
  private readonly sunScattering = uniform(0.55);
  private readonly media = [createVolume(), createVolume()];
  private readonly integrated = createVolume();
  private readonly injections: ComputeNode[];
  private readonly integrations: ComputeNode[];
  private readonly viewProjection = new Matrix4();
  private readonly mistDrift = new Vector2();
  private camera?: Camera;
  private jumpRevision = -1;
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
      const { depth, viewDistance } = this.shadowPass.sampler.getReceiver(uv);
      const fog = this.sampleFog(uv, viewDistance);
      const fogged = vec4(color.rgb.mul(fog.a).add(fog.rgb), color.a);
      const isSurface = depth.lessThan(1);
      const surfaceFog = isSurface.select(this.fogAmount, 0);
      return mix(color, fogged, surfaceFog);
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
    const camera = stage.renderCamera;
    const isPlayerCamera = camera === stage.playerCamera;
    this.fogAmount.value = isPlayerCamera ? 1 : 0;
    if (!isPlayerCamera) {
      this.camera = undefined;
      return;
    }

    const { jumpRevision } = timeOfDay;
    const isSameView =
      camera === this.camera && jumpRevision === this.jumpRevision;
    this.camera = camera;
    this.jumpRevision = jumpRevision;
    this.historyWeight.value = isSameView ? HISTORY_WEIGHT : 0;

    this.previousViewProjection.value.copy(this.viewProjection);
    this.previousCameraPosition.value.copy(this.cameraPosition.value);
    camera.getWorldPosition(this.cameraPosition.value);
    this.cameraWorld.value.copy(camera.matrixWorld);
    this.projectionInverse.value.copy(camera.projectionMatrixInverse);
    this.viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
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
    const drift = weatherState.cloudSpeed * delta * MIST_DRIFT_SCALE;
    this.mistDrift.x = (this.mistDrift.x + drift) % 1;
    this.mistDrift.y = (this.mistDrift.y + drift * 0.6) % 1;
    this.mistOffset.value.set(this.mistDrift.x, 0, this.mistDrift.y);
    const morningMist = getMorningMist(timeOfDay.hour);
    this.mistDensity.value = this.mistSettings.morningDensity * morningMist;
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

  dispose() {
    for (const node of this.injections) node.dispose();
    for (const node of this.integrations) node.dispose();
    for (const volume of this.media) volume.dispose();
    this.integrated.dispose();
  }

  private getRayDirection = Fn<[uv: Node<"vec2">], Node<"vec3">>(([uv]) => {
    const viewPoint = getViewPosition(uv, float(0.5), this.projectionInverse);
    const viewDirection = vec4(viewPoint.normalize(), 0);
    return this.cameraWorld.mul(viewDirection).xyz.normalize();
  });

  private sampleMedium = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const volumeNoise = texture3D(assets.resources.volumeNoise);
      const noiseCoordinate = position
        .div(MIST_TILE_METERS)
        .add(this.mistOffset);
      const billows = volumeNoise.sample(noiseCoordinate).level(float(0)).r;
      const mistShape = smoothstep(0.35, 0.8, billows);
      const heightAboveZero = position.y.max(0);
      const heightFade = exp(heightAboveZero.div(this.mistHeight.negate()));
      const mist = mistShape.mul(heightFade).mul(this.mistDensity);
      return mist.add(this.hazeDensity);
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
      const rayDirection = this.getRayDirection(uv).toVar();
      const position = this.cameraPosition
        .add(rayDirection.mul(distance))
        .toVar();

      const density = this.sampleMedium(position).toVar();
      const sunLight = vec3(0).toVar();
      If(atmosphere.sunIntensity.greaterThan(0), () => {
        const searchDistance = distance.mul(SEARCH_DISTANCE_SCALE);
        const level = getReceiverLevel(searchDistance);
        const shadow = this.shadowPass.sampler.sampleSunVisibility(
          position,
          level,
        );
        const clouds = atmosphere.sunlightThroughClouds(position);
        const cosTheta = rayDirection.dot(atmosphere.sunDirection);
        const phase = getPhase(cosTheta);
        const visibleSun = phase.mul(shadow).mul(clouds);
        const sunRadiance = atmosphere.sunRadiance.mul(visibleSun);
        sunLight.assign(sunRadiance.mul(this.sunScattering));
      });
      const ambient = atmosphere.horizonFogColor.rgb;
      const scattering = ambient.add(sunLight).mul(density);
      const medium = vec4(scattering, density);

      const centerDistance = getSliceDistance(float(z).add(0.5));
      const center = this.cameraPosition.add(rayDirection.mul(centerDistance));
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
          const extinction = sample.a.max(MIN_EXTINCTION);
          const near = getSliceDistance(float(i));
          const far = getSliceDistance(float(i).add(1));
          const sliceTransmittance = exp(
            far.sub(near).mul(extinction).negate(),
          );
          const sliceScattering = sample.rgb
            .mul(float(1).sub(sliceTransmittance))
            .div(extinction);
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
