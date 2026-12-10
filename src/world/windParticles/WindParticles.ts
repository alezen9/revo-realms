import { float, hash, instanceIndex, mix, smoothstep, step } from "three/tsl";
import {
  CircleGeometry,
  InstancedMesh,
  SpriteNodeMaterial,
  type Vector3,
} from "three/webgpu";
import {
  PARTICLE_COUNT,
  PARTICLE_LIFETIME,
  particleUniforms,
  VARIATION_SEED_OFFSET,
  WindParticlesCompute,
} from "./WindParticlesCompute";
import { wind } from "../Wind";
import { ComputeTask } from "../../engine/render/compute/ComputeTask";
import { computePass } from "../../engine/render/compute/ComputePass";
import { pipelineWarmup } from "../../engine/render/PipelineWarmup";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

export class WindParticles {
  private readonly computeTask: ComputeTask;
  private readonly mesh: InstancedMesh;

  constructor() {
    const particlesCompute = new WindParticlesCompute();
    this.computeTask = new ComputeTask({
      label: "WindParticles",
      init: particlesCompute.computeInit,
      update: particlesCompute.computeUpdate,
    });
    this.mesh = new InstancedMesh(
      new CircleGeometry(0.5, 8),
      new WindParticlesMaterial(particlesCompute),
      PARTICLE_COUNT,
    );
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    stage.mainScene.add(this.mesh);
    computePass.add(this.computeTask, {
      phase: "simulation",
      afterUpdate: this.finishUpdate,
    });
    pipelineWarmup.registerTask({
      prepare: this.prewarm,
      restore: () => {},
    });
    this.debug();
  }

  update(delta: number, playerPosition: Vector3) {
    if (!this.computeTask.canUpdate) return;
    const deltaX = playerPosition.x - this.mesh.position.x;
    const deltaZ = playerPosition.z - this.mesh.position.z;
    particleUniforms.uPlayerDeltaXZ.value.set(deltaX, deltaZ);
    particleUniforms.uPlayerPosition.value.copy(playerPosition);
    particleUniforms.uDelta.value = delta;
  }

  private prewarm = async () => {
    this.mesh.visible = true;
    await this.computeTask.init();
    this.computeTask.update();
  };

  private finishUpdate = () => {
    this.mesh.position.copy(particleUniforms.uPlayerPosition.value).setY(0);
    this.mesh.visible = true;
  };

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Wind particles",
      expanded: false,
    });

    folder.addBinding(particleUniforms.uColor, "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(particleUniforms.uSpeed, "value", {
      label: "Speed",
      min: 0,
      max: 3,
      step: 0.01,
    });
    folder.addBinding(particleUniforms.uTurbulence, "value", {
      label: "Turbulence",
      min: 0,
      max: 3,
      step: 0.01,
    });
    folder.addBinding(particleUniforms.uHeight, "value", {
      label: "Height",
      min: 0.5,
      max: 12,
      step: 0.1,
    });
    folder.addBinding(particleUniforms.uSize, "value", {
      label: "Size",
      min: 0.25,
      max: 4,
      step: 0.01,
    });
  }
}

class WindParticlesMaterial extends SpriteNodeMaterial {
  constructor(particlesCompute: WindParticlesCompute) {
    super();

    this.transparent = false;
    this.depthWrite = true;
    this.forceSinglePass = true;

    const data = particlesCompute.data1.element(instanceIndex);
    const particleIndex = float(instanceIndex);
    const seed = hash(particleIndex);
    const variation = hash(particleIndex.add(VARIATION_SEED_OFFSET));
    const lifetime = mix(
      PARTICLE_LIFETIME * 0.82,
      PARTICLE_LIFETIME * 1.18,
      variation,
    );
    const lifeProgress = data.w.div(lifetime).clamp();
    const lifeFadeIn = smoothstep(0, 0.14, lifeProgress);
    const lifeFadeOut = float(1).sub(smoothstep(0.78, 1, lifeProgress));
    const lifeFade = lifeFadeIn.mul(lifeFadeOut);
    const smallSize = mix(0.03, 0.076, seed);
    const largeSize = mix(0.09, 0.18, variation);
    const isLargeParticle = step(0.66, seed);
    const particleSize = mix(smallSize, largeSize, isLargeParticle);
    const gustVisibility = smoothstep(
      seed.mul(0.55),
      1,
      wind.uIntensityDirectional,
    );
    const isAlive = step(0, data.w);
    const isSpawnValid = step(0.001, data.y);
    const visibility = isAlive
      .mul(isSpawnValid)
      .mul(lifeFade)
      .mul(gustVisibility);

    this.positionNode = data.xyz;
    this.scaleNode = particleSize.mul(particleUniforms.uSize).mul(visibility);
    this.colorNode = particleUniforms.uColor.mul(mix(0.48, 0.72, variation));
  }
}
