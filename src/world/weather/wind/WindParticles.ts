import {
  Fn,
  float,
  hash,
  instanceIndex,
  max,
  mix,
  PI2,
  sin,
  smoothstep,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { Color, Mesh, PlaneGeometry, SpriteNodeMaterial } from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../../engine/debug/tweakpaneColor";
import { uGameTimeInSeconds } from "../../../engine/loop/gameTime";
import { pipelineWarmup } from "../../../engine/render/PipelineWarmup";
import { stage } from "../../../engine/render/Stage";
import { sampleTerrainHeight } from "../../terrain/heightfield";
import { wind } from "./Wind";

const PARTICLE_COUNT = 1024;
const FIELD_WIDTH_IN_METERS = 200;
const FIRST_START_IN_METERS = -130;
const LAST_START_IN_METERS = 70;
const MIN_HEIGHT_IN_METERS = 2.5;
const WAVE_LENGTH_IN_METERS = 30;
const WAVE_HEIGHT_IN_METERS = 0.3;

const particleUniforms = {
  uColor: uniform(new Color(0.556, 0.593, 0.566).convertSRGBToLinear()),
  uMinSizeInMeters: uniform(0.045),
  uMaxSizeInMeters: uniform(0.15),
  uMaxHeightInMeters: uniform(5),
  uWaveWidthInMeters: uniform(0.8),
};

export class WindParticles {
  private readonly mesh;

  constructor() {
    this.mesh = this.createMesh();
    pipelineWarmup.registerTask({ prepare: this.show, restore: this.hide });

    this.debug();
  }

  private createMesh() {
    const mesh = new Mesh(new PlaneGeometry(), new WindParticleMaterial());
    mesh.count = PARTICLE_COUNT;
    mesh.name = "wind-particles";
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
    const folder = debugPanel.world.addFolder({
      title: "Wind particles",
      expanded: false,
    });
    folder.addBinding(srgbColorTarget(particleUniforms.uColor.value), "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(particleUniforms.uMinSizeInMeters, "value", {
      label: "Min size (m)",
      min: 0.01,
      max: 0.2,
    });
    folder.addBinding(particleUniforms.uMaxSizeInMeters, "value", {
      label: "Max size (m)",
      min: 0.02,
      max: 0.5,
    });
    folder.addBinding(particleUniforms.uMaxHeightInMeters, "value", {
      label: "Max height (m)",
      min: MIN_HEIGHT_IN_METERS,
      max: 12,
    });
    folder.addBinding(particleUniforms.uWaveWidthInMeters, "value", {
      label: "Wave width (m)",
      min: 0,
      max: 4,
    });
  }
}

class WindParticleMaterial extends SpriteNodeMaterial {
  constructor() {
    super();
    this.transparent = false;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;

    this.positionNode = this.getPosition();

    this.scaleNode = this.getSize();

    const startAngle = hash(instanceIndex.add(12)).mul(PI2);
    const spinSpeed = mix(-0.8, 0.8, hash(instanceIndex.add(24)));
    this.rotationNode = uGameTimeInSeconds.mul(spinSpeed).add(startAngle);

    const brightness = varying(mix(0.6, 1, hash(instanceIndex.add(36))));
    this.colorNode = particleUniforms.uColor.mul(brightness);

    this.opacityNode = this.getLeafShape();
  }

  private getPosition = Fn(() => {
    const speedScale = mix(0.45, 1.45, hash(instanceIndex.add(48)));
    const pathDistance = wind.uBlowTravelInMeters.mul(speedScale);

    const forward = wind.uBlowDirection;
    const sideways = vec2(forward.y.negate(), forward.x);
    const startOffset = mix(
      FIRST_START_IN_METERS,
      LAST_START_IN_METERS,
      hash(instanceIndex.add(60)).add(wind.uBlowSeed).fract(),
    );
    const lane = hash(instanceIndex.add(72)).add(wind.uBlowSeed).fract();
    const laneOffset = lane.sub(0.5).mul(FIELD_WIDTH_IN_METERS);
    const waveFrequency = PI2.div(WAVE_LENGTH_IN_METERS);
    const waveStart = hash(instanceIndex.add(84)).mul(PI2);
    const wavePhase = pathDistance.mul(waveFrequency).add(waveStart);
    const sideWave = sin(wavePhase).mul(particleUniforms.uWaveWidthInMeters);
    const heightWave = sin(wavePhase.mul(0.5)).mul(WAVE_HEIGHT_IN_METERS);
    const positionXZ = wind.uBlowStartXZ
      .add(forward.mul(startOffset.add(pathDistance)))
      .add(sideways.mul(laneOffset.add(sideWave)));

    const heightfield = texture(assets.resources.heightfield.texture);
    const groundHeight = max(sampleTerrainHeight(positionXZ, heightfield), 0);
    const cruiseHeight = mix(
      MIN_HEIGHT_IN_METERS,
      particleUniforms.uMaxHeightInMeters,
      hash(instanceIndex.add(96)),
    );
    const height = groundHeight.add(cruiseHeight).add(heightWave);
    return vec3(positionXZ.x, height, positionXZ.y);
  });

  private getSize = Fn(() => {
    const { uMinSizeInMeters, uMaxSizeInMeters } = particleUniforms;
    const sizeSeed = hash(instanceIndex.add(108));
    const size = mix(
      uMinSizeInMeters,
      uMaxSizeInMeters,
      sizeSeed.mul(sizeSeed),
    );
    const aspectRatio = mix(0.6, 1.4, hash(instanceIndex.add(120)));
    const growthStart = hash(instanceIndex.add(132)).mul(0.35);
    const growthEnd = growthStart.add(0.65);
    const growth = smoothstep(growthStart, growthEnd, wind.uBlowStrength);
    return vec2(1, aspectRatio).mul(size).mul(growth);
  });

  private getLeafShape = Fn(() => {
    const centeredUv = uv().mul(2).sub(1);
    const bend = varying(mix(-0.24, 0.24, hash(instanceIndex.add(144))));
    const bendOffset = centeredUv.y.mul(centeredUv.y).mul(bend);
    const leafPosition = vec2(centeredUv.x.add(bendOffset), centeredUv.y);
    const radiusSquared = leafPosition.dot(leafPosition);
    return float(1).sub(smoothstep(0.66, 0.95, radiusSquared));
  });
}
