import {
  Box3,
  HalfFloatType,
  MathUtils,
  Matrix4,
  Vector2,
  Vector3,
} from "three";
import { Storage3DTexture, type Node } from "three/webgpu";
import {
  exp,
  float,
  Fn,
  getScreenPosition,
  getViewPosition,
  instanceIndex,
  Loop,
  max,
  mix,
  PI,
  screenSize,
  smoothstep,
  texture3D,
  textureStore,
  uint,
  uniform,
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
import type { MainScenePass } from "./MainScenePass";
import type { ShadowPass } from "../shadows/ShadowPass";
import type { DebugFolder } from "../../debug/DebugPanel";
import { renderDevice } from "../RenderDevice";

const GRID_WIDTH = 80;
const GRID_HEIGHT = 45;
const SLICE_COUNT = 32;
const FAR_DISTANCE = 250;
const VOLUME_REGION = new Box3(
  new Vector3(),
  new Vector3(GRID_WIDTH, GRID_HEIGHT, SLICE_COUNT),
);
const HISTORY_WEIGHT = 0.93;
// spreads the points of consecutive frames evenly over a cell
const CELL_OFFSET_STEP = new Vector3(0.8191725, 0.6710436, 0.5497005);
const SHADOW_DISTANCE_SCALE = 6;
const ANISOTROPY = 0.6;
const HAZE_HEIGHT = 22;
const HUMID_HAZE_DENSITY = 0.0035;
const MIST_RISE_START_HOUR = 3;
const MIST_RISE_END_HOUR = 5.5;
const MIST_CLEAR_START_HOUR = 7;
const MIST_CLEAR_END_HOUR = 9.5;
const MIST_TILE_METERS = 48;
const MIST_DRIFT_SCALE = 0.004;

export class VolumetricFogPass {
  private readonly uHazeDensity = uniform(0.0037);
  private readonly uHumidHaze = uniform(0);
  private readonly uMistDensity = uniform(0);
  private readonly uMistHeight = uniform(4.5);
  private readonly uMistOffset = uniform(new Vector2());
  private readonly uSunScattering = uniform(2);
  private readonly mistSettings = { morningDensity: 0.0115 };
  private readonly uCellOffset = uniform(new Vector3());
  private readonly uPreviousView = uniform(new Matrix4());
  private readonly uPreviousProjection = uniform(new Matrix4());
  // rgb -> light the fog adds between the camera and the cell
  // a -> share of the light behind the fog that gets through
  private readonly volume = createVolume();
  private readonly previousVolume = createVolume();
  private readonly updateNode;

  constructor(
    private readonly mainScenePass: MainScenePass,
    private readonly shadowPass: ShadowPass,
  ) {
    this.updateNode = this.fillColumn()
      .compute(GRID_WIDTH * GRID_HEIGHT)
      .setName("Volumetric fog");
  }

  private getRayDirection = Fn<[uv: Node<"vec2">], Node<"vec3">>(([uv]) => {
    const projectionInverse = stage.uCurrentCameraProjectionInverse;
    const viewPoint = getViewPosition(uv, float(0.5), projectionInverse);
    const viewDirection = vec4(viewPoint.normalize(), 0);
    return stage.uCurrentCameraWorldMatrix.mul(viewDirection).xyz;
  });

  private getDensity = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const height = position.y.max(0);
      const hazeFade = exp(height.div(-HAZE_HEIGHT));
      const haze = this.uHazeDensity.add(this.uHumidHaze).mul(hazeFade);

      const mistOffset = vec3(this.uMistOffset.x, 0, this.uMistOffset.y);
      const noiseCoordinate = position.div(MIST_TILE_METERS).add(mistOffset);
      const volumeNoise = texture3D(assets.resources.volumeNoise);
      const billows = volumeNoise.sample(noiseCoordinate).level(float(0)).r;
      const mistShape = smoothstep(0.35, 0.8, billows);
      const mistFade = exp(height.div(this.uMistHeight.negate()));
      const mist = this.uMistDensity.mul(mistShape).mul(mistFade);

      return haze.add(mist);
    },
  );

  private blendWithPrevious = Fn<
    [fog: Node<"vec4">, position: Node<"vec3">],
    Node<"vec4">
  >(([fog, position]) => {
    const viewPoint = this.uPreviousView.mul(vec4(position, 1)).xyz.toVar();
    const uv = getScreenPosition(viewPoint, this.uPreviousProjection).toVar();
    const coordinate = getVolumeCoordinate(uv, viewPoint.length());
    const previousVolume = texture3D(this.previousVolume);
    const previousFog = previousVolume.sample(coordinate).level(float(0));
    const fromCenter = uv.sub(0.5).abs().toVar();
    const wasOnScreen = max(fromCenter.x, fromCenter.y).lessThan(0.5);
    return mix(fog, previousFog, wasOnScreen.select(HISTORY_WEIGHT, 0));
  });

  private fillColumn = Fn(() => {
    const column = uvec2(
      instanceIndex.mod(GRID_WIDTH),
      instanceIndex.div(GRID_WIDTH),
    ).toVar();
    const gridSize = vec2(GRID_WIDTH, GRID_HEIGHT);
    const centerUv = vec2(column).add(0.5).div(gridSize);
    const centerDirection = this.getRayDirection(centerUv).toVar();
    const uv = vec2(column).add(this.uCellOffset.xy).div(gridSize);
    const rayDirection = this.getRayDirection(uv).toVar();
    const phase = getPhase(rayDirection.dot(atmosphere.uSunDirection));
    const sunLight = atmosphere.sunRadiance
      .mul(phase)
      .mul(this.uSunScattering)
      .toVar();
    const light = vec3(0).toVar();
    const transmittance = float(1).toVar();
    const start = float(0).toVar();

    Loop(SLICE_COUNT, ({ i }) => {
      const fraction = float(i).add(1).div(SLICE_COUNT);
      const end = fraction.mul(fraction).mul(FAR_DISTANCE).toVar();
      const distance = mix(start, end, this.uCellOffset.z).toVar();
      const position = stage.uCurrentCameraPosition
        .add(rayDirection.mul(distance))
        .toVar();

      const shadowDistance = distance.mul(SHADOW_DISTANCE_SCALE);
      const shadow = this.shadowPass.samplePoint(position, shadowDistance);
      const clouds = atmosphere.sunlightThroughClouds(position);
      const visibleSun = sunLight.mul(shadow).mul(clouds);
      const sliceLight = visibleSun.add(atmosphere.horizonFogColor.rgb);

      const opticalDepth = this.getDensity(position).mul(end.sub(start));
      const sliceTransmittance = exp(opticalDepth.negate()).toVar();
      const opacity = float(1).sub(sliceTransmittance);
      light.addAssign(sliceLight.mul(opacity).mul(transmittance));
      transmittance.mulAssign(sliceTransmittance);

      const cellEnd = stage.uCurrentCameraPosition.add(
        centerDirection.mul(end),
      );
      const fog = this.blendWithPrevious(vec4(light, transmittance), cellEnd);
      textureStore(this.volume, uvec3(column, uint(i)), fog);
      start.assign(end);
    });
  });

  sampleFog = Fn<[uv: Node<"vec2">, distance: Node<"float">], Node<"vec4">>(
    ([uv, distance]) => {
      const coordinate = getVolumeCoordinate(uv, distance);
      return texture3D(this.volume, coordinate).level(float(0));
    },
  );

  apply = Fn<
    [color: Node<"vec4">, uv: Node<"vec2">, waterDistance: Node<"float">],
    Node<"vec4">
  >(([color, uv, waterDistance]) => {
    const { mainScenePass } = this;
    const pixel = uvec2(uv.mul(screenSize));
    const depth = mainScenePass.loadDepth(pixel).toVar();
    const receiver = mainScenePass.getSurface(uv, depth).toVar();
    const sceneDistance = depth.lessThan(1).select(receiver.w, FAR_DISTANCE);
    const viewDistance = waterDistance
      .greaterThan(0)
      .select(waterDistance, sceneDistance);
    const fog = this.sampleFog(uv, viewDistance).toVar();
    return vec4(color.rgb.mul(fog.a).add(fog.rgb), color.a);
  });

  update(delta: number) {
    const { cloudCover, cloudSpeed } = weatherState;
    const drift = cloudSpeed * delta * MIST_DRIFT_SCALE;
    const mistOffset = this.uMistOffset.value;
    mistOffset.x = (mistOffset.x + drift) % 1;
    mistOffset.y = (mistOffset.y + drift * 0.6) % 1;
    const morningMist = getMorningMist(timeOfDay.hour);
    this.uMistDensity.value = this.mistSettings.morningDensity * morningMist;
    this.uHumidHaze.value = cloudCover * cloudCover * HUMID_HAZE_DENSITY;
  }

  render() {
    const { renderer } = renderDevice;
    const { projectionMatrix, matrixWorldInverse } = stage.currentCamera;
    const cellOffset = this.uCellOffset.value.add(CELL_OFFSET_STEP);
    cellOffset.set(cellOffset.x % 1, cellOffset.y % 1, cellOffset.z % 1);
    renderer.compute(this.updateNode);
    renderer.copyTextureToTexture(
      this.volume,
      this.previousVolume,
      VOLUME_REGION,
    );
    this.uPreviousView.value.copy(matrixWorldInverse);
    this.uPreviousProjection.value.copy(projectionMatrix);
  }

  addBindings(folder: DebugFolder) {
    folder.addBinding(this.uHazeDensity, "value", {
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
    folder.addBinding(this.uMistHeight, "value", {
      label: "Mist height",
      min: 0.5,
      max: 20,
      step: 0.5,
    });
    folder.addBinding(this.uSunScattering, "value", {
      label: "Sun scattering",
      min: 0,
      max: 3,
      step: 0.05,
    });
  }
}

const createVolume = () => {
  const volume = new Storage3DTexture(GRID_WIDTH, GRID_HEIGHT, SLICE_COUNT);
  volume.name = "Volumetric fog";
  volume.type = HalfFloatType;
  volume.generateMipmaps = false;
  return volume;
};

// undoes the squared spacing of the slices, a cell holds the fog up to its far end
const getVolumeCoordinate = Fn<
  [uv: Node<"vec2">, distance: Node<"float">],
  Node<"vec3">
>(([uv, distance]) => {
  const slice = distance.div(FAR_DISTANCE).sqrt().mul(SLICE_COUNT);
  return vec3(uv, slice.sub(0.5).div(SLICE_COUNT));
});

const getPhase = Fn<[cosTheta: Node<"float">], Node<"float">>(([cosTheta]) => {
  const g = float(ANISOTROPY);
  const gSquared = g.mul(g);
  const falloff = gSquared.add(1).sub(cosTheta.mul(g).mul(2)).pow(1.5);
  return float(1).sub(gSquared).div(falloff.mul(PI).mul(4));
});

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
