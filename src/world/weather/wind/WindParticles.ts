import {
  color,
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
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import { Mesh, PlaneGeometry, SpriteNodeMaterial } from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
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
const MAX_HEIGHT_IN_METERS = 5;
const MIN_SIZE_IN_METERS = 0.045;
const MAX_SIZE_IN_METERS = 0.15;
const WAVE_LENGTH_IN_METERS = 30;
const WAVE_WIDTH_IN_METERS = 0.8;
const WAVE_HEIGHT_IN_METERS = 0.3;
const COLOR = color(0x8e9790);

export class WindParticles {
  private readonly mesh;

  constructor() {
    this.mesh = this.createMesh();
    pipelineWarmup.registerTask({ prepare: this.show, restore: this.hide });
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
    this.colorNode = COLOR.mul(brightness);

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
    const sideWave = sin(wavePhase).mul(WAVE_WIDTH_IN_METERS);
    const heightWave = sin(wavePhase.mul(0.5)).mul(WAVE_HEIGHT_IN_METERS);
    const positionXZ = wind.uBlowStartXZ
      .add(forward.mul(startOffset.add(pathDistance)))
      .add(sideways.mul(laneOffset.add(sideWave)));

    const heightfield = texture(assets.resources.heightfield.texture);
    const groundHeight = max(sampleTerrainHeight(positionXZ, heightfield), 0);
    const cruiseHeight = mix(
      MIN_HEIGHT_IN_METERS,
      MAX_HEIGHT_IN_METERS,
      hash(instanceIndex.add(96)),
    );
    const height = groundHeight.add(cruiseHeight).add(heightWave);
    return vec3(positionXZ.x, height, positionXZ.y);
  });

  private getSize = Fn(() => {
    const sizeSeed = hash(instanceIndex.add(108));
    const size = mix(
      MIN_SIZE_IN_METERS,
      MAX_SIZE_IN_METERS,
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
