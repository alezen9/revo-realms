import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { Wind } from "../../Wind";
import type { Stage } from "../../../rendering/scene/Stage";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import { Mesh, Vector2, type Vector3 } from "three";
import { ReadbackBuffer } from "three/webgpu";

import { config, uniforms } from "./grassConfig";
import { debugGrass } from "./grassDebug";
import { GrassBladeGeometry } from "./geometry/GrassBladeGeometry";
import { GrassLighting } from "./material/shading";
import { GrassMaterial } from "./material/GrassMaterial";
import { GrassCompute } from "./compute/GrassCompute";
import type { ComputeTask } from "../../../rendering/gpu/ComputeTask";
import type { GrassMonitoringStats } from "../../../tooling/monitoring/monitoringTypes";

const UINT32_BYTE_SIZE = Uint32Array.BYTES_PER_ELEMENT;
const INDIRECT_FIRST_INSTANCE_FEATURE = "indirect-first-instance";
const INDIRECT_DRAW_BYTE_LENGTH =
  config.LOD_COUNT * config.INDIRECT_ARGS_STRIDE * UINT32_BYTE_SIZE;
const { TRAIL_MAX_SWEEP, WIND_RESPONSE_SECONDS } = config;

type GrassDependencies = {
  assets: Assets;
  graphics: Graphics;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
};

export class Grass {
  private compute;
  private materials: GrassMaterial[];
  private computeTask: ComputeTask;
  private monitoringReadback?: ReadbackBuffer;
  private hasDispatched = false;
  private drawingBufferSize = new Vector2();

  private readonly graphics: Graphics;
  private readonly wind: Wind;
  private readonly stage: Stage;

  constructor(
    { assets, graphics, wind, stage, debugPanel }: GrassDependencies,
    initialPosition: Vector3,
    lighting: GrassLighting,
  ) {
    this.graphics = graphics;
    this.wind = wind;
    this.stage = stage;

    this.compute = new GrassCompute(assets, stage);

    this.validateRequiredFeatures();
    this.materials = config.LOD_DRAW_PROFILES.map(
      (_, lod) => new GrassMaterial(graphics, this.compute, lod, lighting),
    );
    uniforms.uPlayerPosition.value.copy(initialPosition);
    uniforms.uTrailStart.value.set(initialPosition.x, initialPosition.z);

    this.computeTask = graphics.createComputeTask({
      label: "Grass",
      init: this.compute.computeInit,
      update: [
        this.compute.computeResetInstanceCount,
        this.compute.computeUpdate,
        this.compute.computeCompact,
      ],
    });

    graphics.scheduleComputeTask(this.computeTask, {
      phase: "terrain",
      afterUpdate: this.finishUpdate,
    });

    config.LOD_DRAW_PROFILES.forEach(({ segments }, lod) => {
      stage.mainScene.add(this.createMesh(segments, lod));
    });

    debugGrass(debugPanel, uniforms, config);
  }

  private validateRequiredFeatures() {
    if (this.graphics.renderer.hasFeature(INDIRECT_FIRST_INSTANCE_FEATURE)) {
      return;
    }

    throw new Error(
      `[Grass] This device does not support the required WebGPU feature "${INDIRECT_FIRST_INSTANCE_FEATURE}"`,
    );
  }

  private createMesh(segments: number, lod: number) {
    const geometry = new GrassBladeGeometry({
      nSegments: segments,
      bladeHeight: config.BLADE_HEIGHT,
    });

    geometry.instanceCount = config.BLADE_COUNT;

    const indirectByteOffset =
      lod * config.INDIRECT_ARGS_STRIDE * UINT32_BYTE_SIZE;

    geometry.setIndirect(
      this.compute.indirectDrawAttribute,
      indirectByteOffset,
    );

    const mesh = new Mesh(geometry, this.materials[lod]);
    mesh.frustumCulled = false;

    return mesh;
  }

  update(delta: number, playerPosition: Vector3, isGrounded: boolean) {
    uniforms.uPlayerPosition.value.copy(playerPosition);
    uniforms.uRenderCameraPosition.value.copy(this.stage.renderCamera.position);
    const camera = this.stage.playerCamera;
    this.graphics.renderer.getDrawingBufferSize(this.drawingBufferSize);
    uniforms.uLodPixelScale.value =
      camera.projectionMatrix.elements[5] * this.drawingBufferSize.y * 0.5;
    camera.getWorldDirection(uniforms.uLodViewDirection.value);
    uniforms.uLodNearPlane.value = camera.near;
    const wasGrounded = uniforms.uIsGrounded.value;
    uniforms.uIsGrounded.value = isGrounded;
    if (!this.computeTask.canUpdate) {
      uniforms.uTrailStart.value.set(playerPosition.x, playerPosition.z);
      return;
    }

    const windResponse = -Math.expm1(-delta / WIND_RESPONSE_SECONDS);
    uniforms.uDirectionalWind.value
      .multiplyScalar(1 - windResponse)
      .addScaledVector(
        this.wind.uDirection.value,
        this.wind.uIntensityDirectional.value * windResponse,
      );
    uniforms.uAmbientPhase.value += uniforms.uAmbientSpeed.value * delta;

    const trailStart = uniforms.uTrailStart.value;
    const sweepX = playerPosition.x - trailStart.x;
    const sweepZ = playerPosition.z - trailStart.y;
    const sweepLengthSquared = sweepX * sweepX + sweepZ * sweepZ;
    const isSweepBroken =
      sweepLengthSquared > TRAIL_MAX_SWEEP * TRAIL_MAX_SWEEP;
    if (isSweepBroken || !wasGrounded || !isGrounded)
      trailStart.set(playerPosition.x, playerPosition.z);
    uniforms.uTrailDelta.value += delta;
  }

  private finishUpdate = () => {
    const { x, z } = uniforms.uPlayerPosition.value;
    uniforms.uTrailStart.value.set(x, z);
    uniforms.uTrailDelta.value = 0;
    this.hasDispatched = true;
  };

  readMonitoringStats = async (): Promise<GrassMonitoringStats | undefined> => {
    if (!this.hasDispatched) return;
    if (!this.monitoringReadback) {
      this.monitoringReadback = new ReadbackBuffer(INDIRECT_DRAW_BYTE_LENGTH);
      this.monitoringReadback.name = "grass.indirectDrawArguments";
    }
    const { monitoringReadback } = this;

    try {
      const readback = await this.graphics.renderer.getArrayBufferAsync(
        this.compute.indirectDrawAttribute,
        monitoringReadback,
      );
      const buffer = readback.buffer;

      if (!buffer) {
        throw new Error("[Grass] monitoring readback returned no data");
      }

      const drawArguments = new Uint32Array(buffer);
      const renderedPerLod = new Array<number>(config.LOD_COUNT);

      let rendered = 0;
      let renderedTriangles = 0;
      let allocatedTriangles = 0;

      for (let lod = 0; lod < config.LOD_COUNT; lod++) {
        const profile = config.LOD_DRAW_PROFILES[lod];

        const renderedBlades =
          drawArguments[
            lod * config.INDIRECT_ARGS_STRIDE + config.INSTANCE_COUNT_INDEX
          ];

        const trianglesPerBlade = profile.indexCount / 3;

        renderedPerLod[lod] = renderedBlades;
        rendered += renderedBlades;
        renderedTriangles += renderedBlades * trianglesPerBlade;
        allocatedTriangles += config.BLADE_COUNT * trianglesPerBlade;
      }

      return {
        rendered,
        renderedPerLod,
        segmentsPerLod: config.LOD_DRAW_PROFILES.map(
          ({ segments }) => segments,
        ),
        total: config.BLADE_COUNT,
        renderedTriangles,
        allocatedTriangles,
      };
    } finally {
      monitoringReadback.release();
    }
  };
}
