import {
  abs,
  cameraPosition,
  cos,
  float,
  floor,
  Fn,
  hash,
  instanceIndex,
  max,
  mix,
  PI2,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varyingProperty,
  vec2,
  vec3,
} from "three/tsl";
import {
  Color,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
} from "three/webgpu";
import { assets } from "../../engine/assets/Assets";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { uGameTimeInSeconds } from "../../engine/loop/gameTime";
import { pipelineWarmup } from "../../engine/render/PipelineWarmup";
import { stage } from "../../engine/render/Stage";
import { guidingWind } from "../guidingWind/GuidingWind";
import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { sampleTerrainHeight } from "../terrain/heightfield";
import { weatherSystem } from "../weather/WeatherSystem";

const STREAK_COUNT = 16;
const STREAK_SEGMENT_COUNT = 16;
const SPAWN_HALF_SIZE_IN_METERS = 55;
const FIELD_FADE_START_IN_METERS = 55;
const FIELD_FADE_END_IN_METERS = 80;
const GROUND_CLEARANCE_IN_METERS = 2.5;

const streakUniforms = {
  uActivationTimeInSeconds: uniform(0),
  uSpawnOriginXZ: uniform(new Vector2()),
  uTravelSpeedInMetersPerSecond: uniform(0),
  uColor: uniform(new Color(0.68, 0.715, 0.687).convertSRGBToLinear()),
  uOpacity: uniform(0.12),
  uLengthInMeters: uniform(16),
  uWidthInMeters: uniform(0.4),
  uMaxHeightInMeters: uniform(8),
  uCurveAmplitudeInMeters: uniform(1.8),
  uCurveWavelengthInMeters: uniform(22),
};

export class WindStreaks {
  private readonly mesh;

  constructor() {
    const material = new WindStreakMaterial();
    this.mesh = new Mesh(new WindStreakGeometry(), material);
    this.mesh.name = "wind-streaks";
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    stage.mainScene.add(this.mesh);

    pipelineWarmup.registerTask({
      prepare: () => {
        this.mesh.visible = true;
      },
      restore: () => {
        this.mesh.visible = false;
      },
    });

    if (TOOLING_FLAGS.debug) debugWindStreaks(material);
  }

  update = () => {
    const isActive = guidingWind.uIntensityDirectional.value > 0;
    if (isActive && !this.mesh.visible) {
      streakUniforms.uActivationTimeInSeconds.value = uGameTimeInSeconds.value;
      streakUniforms.uSpawnOriginXZ.value.set(
        player.uPosition.value.x,
        player.uPosition.value.z,
      );
      streakUniforms.uTravelSpeedInMetersPerSecond.value =
        weatherSystem.guidingWindSpeedInMetersPerSecond;
    }
    this.mesh.visible = isActive;
  };
}

class WindStreakGeometry extends InstancedBufferGeometry {
  constructor() {
    super();
    const plane = new PlaneGeometry(1, 1, 1, STREAK_SEGMENT_COUNT);
    this.setIndex(plane.index);
    for (const [name, attribute] of Object.entries(plane.attributes))
      this.setAttribute(name, attribute);
    this.instanceCount = STREAK_COUNT;
  }
}

class WindStreakMaterial extends MeshBasicNodeMaterial {
  private readonly vertexOpacityFactor = varyingProperty("float");

  constructor() {
    super({
      transparent: true,
      depthWrite: false,
      forceSinglePass: true,
      side: DoubleSide,
    });

    this.positionNode = this.getVertexPosition();

    this.colorNode = streakUniforms.uColor;

    this.opacityNode = this.getOpacity();
  }

  private getVertexPosition = Fn(() => {
    const lifetimeInSeconds = mix(3.5, 5.5, hash(instanceIndex.add(12)));
    const elapsedInSeconds = uGameTimeInSeconds
      .sub(streakUniforms.uActivationTimeInSeconds)
      .max(0);
    const initialAgeInSeconds = lifetimeInSeconds
      .mul(hash(instanceIndex.add(24)))
      .mul(0.55);
    const cycleTimeInSeconds = elapsedInSeconds.add(initialAgeInSeconds);
    const cycleIndex = floor(cycleTimeInSeconds.div(lifetimeInSeconds));
    const ageInSeconds = cycleTimeInSeconds.mod(lifetimeInSeconds).toVar();
    const lifeProgress = ageInSeconds.div(lifetimeInSeconds);
    const headToTailProgress = uv().y;
    const forwardDirectionXZ = guidingWind.uDirection;
    const lateralDirectionXZ = vec2(
      forwardDirectionXZ.y.negate(),
      forwardDirectionXZ.x,
    );

    const spawnSeed = cycleIndex.mul(STREAK_COUNT);
    const forwardSample = float(instanceIndex)
      .div(STREAK_COUNT)
      .add(hash(spawnSeed))
      .fract();
    const lateralSample = float(instanceIndex)
      .mul(0.61803398875)
      .add(hash(spawnSeed.add(48)))
      .fract();
    const forwardSpawnOffsetInMeters = mix(
      -SPAWN_HALF_SIZE_IN_METERS,
      SPAWN_HALF_SIZE_IN_METERS,
      forwardSample,
    );
    const lateralSpawnOffsetInMeters = mix(
      -SPAWN_HALF_SIZE_IN_METERS,
      SPAWN_HALF_SIZE_IN_METERS,
      lateralSample,
    );
    const speedScale = mix(0.8, 1.2, hash(instanceIndex.add(120)));
    const travelDistanceInMeters = ageInSeconds
      .sub(lifetimeInSeconds.mul(0.5))
      .mul(streakUniforms.uTravelSpeedInMetersPerSecond)
      .mul(speedScale);
    const streakCenterXZ = streakUniforms.uSpawnOriginXZ
      .add(
        forwardDirectionXZ.mul(
          forwardSpawnOffsetInMeters.add(travelDistanceInMeters),
        ),
      )
      .add(lateralDirectionXZ.mul(lateralSpawnOffsetInMeters))
      .toVar();

    const lengthInMeters = streakUniforms.uLengthInMeters.mul(
      mix(0.7, 1.3, hash(instanceIndex.add(36))),
    );
    const distanceAlongWindInMeters = float(0.5)
      .sub(headToTailProgress)
      .mul(lengthInMeters);
    const amplitudeInMeters = streakUniforms.uCurveAmplitudeInMeters.mul(
      mix(0.65, 1.35, hash(instanceIndex.add(72))),
    );
    const wavelengthInMeters = streakUniforms.uCurveWavelengthInMeters.mul(
      mix(0.75, 1.25, hash(instanceIndex.add(84))),
    );
    const waveNumberInRadiansPerMeter = float(PI2).div(wavelengthInMeters);
    const phaseOffsetInRadians = hash(instanceIndex.add(96)).mul(PI2);
    const curvePhaseInRadians = distanceAlongWindInMeters
      .mul(waveNumberInRadiansPerMeter)
      .add(ageInSeconds.mul(1.6))
      .add(phaseOffsetInRadians)
      .toVar();
    const lateralOffsetInMeters =
      sin(curvePhaseInRadians).mul(amplitudeInMeters);
    const lateralSlope = cos(curvePhaseInRadians)
      .mul(amplitudeInMeters)
      .mul(waveNumberInRadiansPerMeter);
    const centerWorldXZ = streakCenterXZ
      .add(forwardDirectionXZ.mul(distanceAlongWindInMeters))
      .add(lateralDirectionXZ.mul(lateralOffsetInMeters))
      .toVar();
    const halfMapSizeInMeters = float(realmConfig.HALF_MAP_SIZE);
    const insideHeightmapFactor = step(
      max(abs(centerWorldXZ.x), abs(centerWorldXZ.y)),
      halfMapSizeInMeters,
    );
    const clampedPositionWorldXZ = centerWorldXZ.clamp(
      halfMapSizeInMeters.negate(),
      halfMapSizeInMeters,
    );
    const heightfield = texture(assets.resources.heightfield.texture);
    const surfaceHeightInMeters = sampleTerrainHeight(
      clampedPositionWorldXZ,
      heightfield,
    )
      .max(0)
      .mul(insideHeightmapFactor);
    const heightSeed = hash(instanceIndex.add(60));
    const cruiseHeightInMeters = mix(
      GROUND_CLEARANCE_IN_METERS,
      max(streakUniforms.uMaxHeightInMeters, GROUND_CLEARANCE_IN_METERS),
      heightSeed.mul(heightSeed),
    );
    const centerWorldHeightInMeters =
      surfaceHeightInMeters.add(cruiseHeightInMeters);
    const centerWorldPosition = vec3(
      centerWorldXZ.x,
      centerWorldHeightInMeters,
      centerWorldXZ.y,
    ).toVar();

    const tangentXZ = forwardDirectionXZ.add(
      lateralDirectionXZ.mul(lateralSlope),
    );
    const tangentDirection = vec3(tangentXZ.x, 0, tangentXZ.y).normalize();
    const viewOffset = cameraPosition.sub(centerWorldPosition);
    const viewDirection = viewOffset.div(viewOffset.length().max(1e-5));
    const cameraSide = tangentDirection.cross(viewDirection);
    const cameraSideLength = cameraSide.length();
    const horizontalSide = tangentDirection.cross(vec3(0, 1, 0));
    const alignedHorizontalSide = horizontalSide.mul(
      step(0, cameraSide.dot(horizontalSide)).mul(2).sub(1),
    );
    const streakSide = mix(
      alignedHorizontalSide,
      cameraSide.div(cameraSideLength.max(1e-5)),
      smoothstep(0.05, 0.2, cameraSideLength),
    ).normalize();

    const widthScale = mix(0.6, 1.4, hash(instanceIndex.add(108)));
    const headTaper = smoothstep(0, 0.18, headToTailProgress);
    const tailTaper = float(1).sub(headToTailProgress).pow(1.5);
    const halfWidthInMeters = streakUniforms.uWidthInMeters
      .mul(0.5)
      .mul(widthScale)
      .mul(headTaper)
      .mul(tailTaper);
    const sideOffsetInMeters = streakSide
      .mul(uv().x.mul(2).sub(1))
      .mul(halfWidthInMeters);

    const lifeFadeIn = smoothstep(0, 0.18, lifeProgress);
    const lifeFadeOut = float(1).sub(smoothstep(0.65, 1, lifeProgress));
    const playerOffsetXZ = streakCenterXZ.sub(player.uPosition.xz);
    const fieldDistanceInMeters = max(
      abs(playerOffsetXZ.dot(forwardDirectionXZ)),
      abs(playerOffsetXZ.dot(lateralDirectionXZ)),
    );
    const boundaryFade = float(1).sub(
      smoothstep(
        FIELD_FADE_START_IN_METERS,
        FIELD_FADE_END_IN_METERS,
        fieldDistanceInMeters,
      ),
    );
    this.vertexOpacityFactor.assign(
      lifeFadeIn.mul(lifeFadeOut).mul(boundaryFade),
    );

    return centerWorldPosition.add(sideOffsetInMeters);
  });

  private getOpacity = Fn(() => {
    const headToTailProgress = uv().y;
    const distanceFromStreakCenter = abs(uv().x.mul(2).sub(1));
    const edgeFade = float(1).sub(
      smoothstep(0.08, 0.92, distanceFromStreakCenter),
    );
    const headFade = smoothstep(0, 0.12, headToTailProgress);
    const tailFade = float(1).sub(smoothstep(0.25, 1, headToTailProgress));

    const fadeRange = float(0.65);
    const fadeStart = headToTailProgress.mul(float(1).sub(fadeRange));
    const guidingFadeIn = guidingWind.uDirectionalWindFadeInProgress
      .sub(fadeStart)
      .div(fadeRange)
      .clamp();
    const guidingFadeOut = float(1).sub(
      guidingWind.uDirectionalWindFadeOutProgress
        .sub(fadeStart)
        .div(fadeRange)
        .clamp(),
    );

    return this.vertexOpacityFactor
      .mul(streakUniforms.uOpacity)
      .mul(edgeFade)
      .mul(headFade)
      .mul(tailFade)
      .mul(guidingFadeIn)
      .mul(guidingFadeOut);
  });
}

const debugWindStreaks = (material: WindStreakMaterial) => {
  const folder = debugPanel.world.addFolder({
    title: "Wind streaks",
    expanded: false,
  });
  folder.addBinding(material, "wireframe", { label: "Wireframe" });
  folder.addBinding(srgbColorTarget(streakUniforms.uColor.value), "value", {
    label: "Color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(streakUniforms.uOpacity, "value", {
    label: "Opacity",
    min: 0,
    max: 1,
    step: 0.01,
  });
  folder.addBinding(streakUniforms.uLengthInMeters, "value", {
    label: "Length (m)",
    min: 4,
    max: 30,
    step: 0.5,
  });
  folder.addBinding(streakUniforms.uWidthInMeters, "value", {
    label: "Width (m)",
    min: 0.1,
    max: 1.5,
    step: 0.01,
  });
  folder.addBinding(streakUniforms.uMaxHeightInMeters, "value", {
    label: "Max height (m)",
    min: GROUND_CLEARANCE_IN_METERS,
    max: 12,
    step: 0.1,
  });
  folder.addBinding(streakUniforms.uCurveAmplitudeInMeters, "value", {
    label: "Curve amplitude (m)",
    min: 0,
    max: 5,
    step: 0.1,
  });
  folder.addBinding(streakUniforms.uCurveWavelengthInMeters, "value", {
    label: "Curve wavelength (m)",
    min: 8,
    max: 40,
    step: 0.5,
  });
};
