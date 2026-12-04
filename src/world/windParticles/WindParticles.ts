import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Wind } from "../Wind";
import type { Stage } from "../../rendering/scene/Stage";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { PipelineWarmup } from "../../rendering/PipelineWarmup";
import { CircleGeometry, InstancedMesh, type Vector3 } from "three/webgpu";
import type { ComputeTask } from "../../rendering/gpu/ComputeTask";

import { config, uniforms } from "./windParticlesConfig";
import { WindParticlesCompute } from "./WindParticlesCompute";
import { debugWindParticles } from "./windParticlesDebug";
import { WindParticlesMaterial } from "./WindParticlesMaterial";

const { PARTICLE_COUNT } = config;

type WindParticlesDependencies = {
  assets: Assets;
  graphics: Graphics;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
  pipelineWarmup: PipelineWarmup;
};

export class WindParticles {
  private particlesCompute;
  private material;
  private computeTask: ComputeTask;
  private mesh: InstancedMesh;

  private readonly pipelineWarmup: PipelineWarmup;

  constructor({
    assets,
    graphics,
    wind,
    stage,
    debugPanel,
    pipelineWarmup,
  }: WindParticlesDependencies) {
    this.pipelineWarmup = pipelineWarmup;

    this.particlesCompute = new WindParticlesCompute(assets, wind);
    this.material = new WindParticlesMaterial(wind, this.particlesCompute);

    this.computeTask = graphics.createComputeTask({
      label: "WindParticles",
      init: this.particlesCompute.computeInit,
      update: this.particlesCompute.computeUpdate,
    });
    this.mesh = this.createMesh();
    stage.mainScene.add(this.mesh);
    graphics.scheduleComputeTask(this.computeTask, {
      phase: "simulation",
      afterUpdate: this.finishUpdate,
    });
    this.registerPrewarmTask();
    debugWindParticles(debugPanel);
  }

  private createMesh() {
    const mesh = new InstancedMesh(
      new CircleGeometry(0.5, 8),
      this.material,
      PARTICLE_COUNT,
    );
    mesh.visible = false;
    mesh.frustumCulled = false;
    return mesh;
  }

  private registerPrewarmTask() {
    this.pipelineWarmup.registerTask({
      prepare: async () => {
        this.mesh.visible = true;
        await this.computeTask.init();
        this.computeTask.update();
      },
      restore: () => {},
    });
  }

  update(delta: number, playerPosition: Vector3) {
    if (!this.computeTask.canUpdate) return;
    const deltaX = playerPosition.x - this.mesh.position.x;
    const deltaZ = playerPosition.z - this.mesh.position.z;
    uniforms.uPlayerDeltaXZ.value.set(deltaX, deltaZ);
    uniforms.uPlayerPosition.value.copy(playerPosition);
    uniforms.uDelta.value = delta;
  }

  private finishUpdate = () => {
    this.mesh.position.copy(uniforms.uPlayerPosition.value).setY(0);
    this.mesh.visible = true;
  };
}
