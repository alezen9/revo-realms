import {
  cameraPosition,
  cos,
  Fn,
  float,
  hash,
  instanceIndex,
  max,
  mix,
  PI,
  PI2,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  Color,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Vector2,
} from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../../engine/debug/tweakpaneColor";
import { TOOLING_FLAGS } from "../../../engine/debug/toolingFlags";
import { uGameDeltaTimeInSeconds } from "../../../engine/loop/gameTime";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { pipelineWarmup } from "../../../engine/render/PipelineWarmup";
import { stage } from "../../../engine/render/Stage";
import { player } from "../../player/Player";
import { sampleTerrainHeight } from "../../terrain/heightfield";
import { wind } from "./Wind";

const STREAK_COUNT = 24;
const SEGMENT_COUNT = 64;
const FIELD_WIDTH_IN_METERS = 80;
const FIRST_START_IN_METERS = -45;
const LAST_START_IN_METERS = 25;
const LONGEST_START_DELAY_IN_METERS = 20;
const MIN_HEIGHT_IN_METERS = 2.5;
const GOLDEN_RATIO_CONJUGATE = 0.61803398875;

const streakUniforms = {
  uBlowStartXZ: uniform(new Vector2()),
  uBlowTravelInMeters: uniform(0),
  uBlowSeed: uniform(0),
  uColor: uniform(new Color(1, 1, 1)),
  uOpacity: uniform(0.3),
  uLengthInMeters: uniform(34),
  uWidthInMeters: uniform(0.4),
  uMaxHeightInMeters: uniform(6),
  uWaveLengthInMeters: uniform(30),
  uWaveWidthInMeters: uniform(2.4),
  uWaveHeightInMeters: uniform(1.2),
};

export class WindStreaks {
  private readonly mesh;

  constructor() {
    const material = new WindStreakMaterial();
    const geometry = new PlaneGeometry(1, 1, 1, SEGMENT_COUNT);
    this.mesh = new Mesh(geometry, material);
    this.mesh.count = STREAK_COUNT;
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
    const { uBlowStartXZ, uBlowTravelInMeters, uBlowSeed } = streakUniforms;
    const blowStrength = wind.uBlowStrength.value;
    const isActive = blowStrength > 0;
    if (isActive && !this.mesh.visible) {
      const { x, z } = player.uPosition.value;
      uBlowStartXZ.value.set(x, z);
      uBlowTravelInMeters.value = 0;
      uBlowSeed.value = Math.random();
    }
    const speedInMetersPerSecond =
      wind.blowSpeedInMetersPerSecond * blowStrength;
    uBlowTravelInMeters.value +=
      speedInMetersPerSecond * uGameDeltaTimeInSeconds.value;
    this.mesh.visible = isActive;
  };
}

class WindStreakMaterial extends MeshBasicNodeMaterial {
  constructor() {
    super({
      transparent: true,
      depthWrite: false,
      forceSinglePass: true,
      side: DoubleSide,
    });

    this.positionNode = this.getVertexPosition();

    const lightOnStreak = atmosphere.skyLightUp.rgb.add(
      atmosphere.sunRadiance.rgb.div(PI),
    );
    this.colorNode = lightOnStreak.mul(streakUniforms.uColor);

    const edgeFade = float(1).sub(uv().x.mul(2).sub(1).abs());
    const tailFade = float(1).sub(uv().y);
    this.opacityNode = streakUniforms.uOpacity.mul(edgeFade).mul(tailFade);
  }

  private getVertexPosition = Fn(() => {
    const headToTailProgress = uv().y;
    const size = mix(0.7, 1.3, hash(instanceIndex.add(12)));
    const speedScale = mix(0.8, 1.2, hash(instanceIndex.add(24)));
    const startDelayInMeters = hash(instanceIndex.add(36)).mul(
      LONGEST_START_DELAY_IN_METERS,
    );

    // where the streak is on its path
    const lengthInMeters = streakUniforms.uLengthInMeters.mul(size);
    const headDistance = streakUniforms.uBlowTravelInMeters
      .mul(speedScale)
      .sub(startDelayInMeters)
      .max(0);
    const tailDistance = headDistance
      .sub(lengthInMeters.mul(wind.uBlowStrength))
      .max(0);
    const growth = headDistance.sub(tailDistance).div(lengthInMeters);
    const pathDistance = mix(headDistance, tailDistance, headToTailProgress);

    // the path, it never moves
    const forward = wind.uBlowDirection;
    const sideways = vec2(forward.y.negate(), forward.x);
    const startOffset = mix(
      FIRST_START_IN_METERS,
      LAST_START_IN_METERS,
      float(instanceIndex).div(STREAK_COUNT),
    );
    const lane = float(instanceIndex)
      .mul(GOLDEN_RATIO_CONJUGATE)
      .add(streakUniforms.uBlowSeed)
      .fract();
    const laneOffset = lane.sub(0.5).mul(FIELD_WIDTH_IN_METERS);
    const waveFrequency = float(PI2).div(
      streakUniforms.uWaveLengthInMeters.mul(size),
    );
    const waveWidthInMeters = streakUniforms.uWaveWidthInMeters.mul(size);
    const waveStart = hash(instanceIndex.add(48)).mul(PI2);
    const wavePhase = pathDistance.mul(waveFrequency).add(waveStart);
    const sideWave = sin(wavePhase).mul(waveWidthInMeters);
    const heightWave = sin(wavePhase.mul(0.5)).mul(
      streakUniforms.uWaveHeightInMeters,
    );
    const positionXZ = streakUniforms.uBlowStartXZ
      .add(forward.mul(startOffset.add(pathDistance)))
      .add(sideways.mul(laneOffset.add(sideWave)));

    const heightfield = texture(assets.resources.heightfield.texture);
    const groundHeight = max(sampleTerrainHeight(positionXZ, heightfield), 0);
    const cruiseHeight = mix(
      MIN_HEIGHT_IN_METERS,
      streakUniforms.uMaxHeightInMeters,
      hash(instanceIndex.add(60)),
    );
    const height = groundHeight.add(cruiseHeight).add(heightWave);
    const position = vec3(positionXZ.x, height, positionXZ.y);

    // the ribbon around the path
    const sideSlope = cos(wavePhase).mul(waveFrequency).mul(waveWidthInMeters);
    const headingXZ = forward.add(sideways.mul(sideSlope)).normalize();
    const heading = vec3(headingXZ.x, 0, headingXZ.y);
    const toCamera = cameraPosition.sub(position).normalize();
    const cameraSide = heading.cross(toCamera);
    // a streak that points at the camera gets thinner, so it never flips over
    const side = cameraSide.div(cameraSide.length().max(0.2));
    const headTaper = smoothstep(0, 0.18, headToTailProgress);
    const tailTaper = float(1).sub(headToTailProgress);
    const widthInMeters = streakUniforms.uWidthInMeters
      .mul(size)
      .mul(growth)
      .mul(headTaper)
      .mul(tailTaper);
    const sideOffset = side.mul(uv().x.sub(0.5)).mul(widthInMeters);

    return position.add(sideOffset);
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
    max: 60,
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
    min: MIN_HEIGHT_IN_METERS,
    max: 12,
    step: 0.1,
  });
  folder.addBinding(streakUniforms.uWaveLengthInMeters, "value", {
    label: "Wave length (m)",
    min: 10,
    max: 80,
    step: 1,
  });
  folder.addBinding(streakUniforms.uWaveWidthInMeters, "value", {
    label: "Wave width (m)",
    min: 0,
    max: 8,
    step: 0.1,
  });
  folder.addBinding(streakUniforms.uWaveHeightInMeters, "value", {
    label: "Wave height (m)",
    min: 0,
    max: 4,
    step: 0.1,
  });
};
