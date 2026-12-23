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
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
} from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { pipelineWarmup } from "../../../engine/render/PipelineWarmup";
import { stage } from "../../../engine/render/Stage";
import { sampleTerrainHeight } from "../../terrain/heightfield";
import { wind } from "./Wind";

const STREAK_COUNT = 8;
const SEGMENT_COUNT = 64;
const FIELD_WIDTH_IN_METERS = 80;
const FIRST_START_IN_METERS = -45;
const LAST_START_IN_METERS = 25;
const LONGEST_START_DELAY_IN_METERS = 20;
const MIN_HEIGHT_IN_METERS = 2.5;
const MAX_HEIGHT_IN_METERS = 6;
const WAVE_LENGTH_IN_METERS = 30;
const WAVE_WIDTH_IN_METERS = 2.4;
const WAVE_HEIGHT_IN_METERS = 1.2;
const GOLDEN_RATIO_CONJUGATE = 0.61803398875;

const streakUniforms = {
  uOpacity: uniform(0.3),
  uLengthInMeters: uniform(34),
  uWidthInMeters: uniform(0.4),
};

export class WindStreaks {
  private readonly mesh;

  constructor() {
    this.mesh = this.createMesh();
    pipelineWarmup.registerTask({ prepare: this.show, restore: this.hide });

    this.debug();
  }

  private createMesh() {
    const geometry = new PlaneGeometry(1, 1, 1, SEGMENT_COUNT);
    const mesh = new Mesh(geometry, new WindStreakMaterial());
    mesh.count = STREAK_COUNT;
    mesh.name = "wind-streaks";
    mesh.visible = false;
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);
    return mesh;
  }

  update() {
    this.mesh.visible = wind.isBlowing;
  }

  private show = () => {
    this.mesh.visible = true;
  };

  private hide = () => {
    this.mesh.visible = false;
  };

  private debug() {
    const folder = debugPanel.weather.addFolder({
      title: "Wind streaks",
      expanded: false,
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
  }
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

    const sunlight = atmosphere.sunRadiance.rgb.div(PI);
    this.colorNode = atmosphere.skyLightUp.rgb.add(sunlight);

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
    const headDistance = wind.uBlowTravelInMeters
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
      .add(wind.uBlowSeed)
      .fract();
    const laneOffset = lane.sub(0.5).mul(FIELD_WIDTH_IN_METERS);
    const waveFrequency = PI2.div(size.mul(WAVE_LENGTH_IN_METERS));
    const waveWidthInMeters = size.mul(WAVE_WIDTH_IN_METERS);
    const waveStart = hash(instanceIndex.add(48)).mul(PI2);
    const wavePhase = pathDistance.mul(waveFrequency).add(waveStart);
    const sideWave = sin(wavePhase).mul(waveWidthInMeters);
    const heightWave = sin(wavePhase.mul(0.5)).mul(WAVE_HEIGHT_IN_METERS);
    const positionXZ = wind.uBlowStartXZ
      .add(forward.mul(startOffset.add(pathDistance)))
      .add(sideways.mul(laneOffset.add(sideWave)));

    const heightfield = texture(assets.resources.heightfield.texture);
    const groundHeight = max(sampleTerrainHeight(positionXZ, heightfield), 0);
    const cruiseHeight = mix(
      MIN_HEIGHT_IN_METERS,
      MAX_HEIGHT_IN_METERS,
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
