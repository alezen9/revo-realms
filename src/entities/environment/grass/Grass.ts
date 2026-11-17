import { Mesh, Vector2 } from "three";
import { ReadbackBuffer } from "three/webgpu";
import { type State } from "../../../Game";
import {
  stage,
  graphics,
  eventBus,
  performanceMonitor,
  wind,
} from "../../../systems";
import { config, uniforms } from "./grassConfig";
import { debugGrass } from "./grassDebug";
import { GrassBladeGeometry } from "./geometry/GrassBladeGeometry";
import { GrassMaterial } from "./material/GrassMaterial";
import { GrassCompute } from "./compute/GrassCompute";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import type { GrassMonitoringStats } from "../../../systems/monitoring/monitoringTypes";

const UINT32_BYTE_SIZE = Uint32Array.BYTES_PER_ELEMENT;
const INDIRECT_FIRST_INSTANCE_FEATURE = "indirect-first-instance";
const INDIRECT_DRAW_BYTE_LENGTH =
  config.LOD_COUNT * config.INDIRECT_ARGS_STRIDE * UINT32_BYTE_SIZE;
const { TRAIL_MAX_SWEEP, WIND_RESPONSE_SECONDS } = config;

export class Grass {
  private compute = new GrassCompute();
  private materials = config.LOD_DRAW_PROFILES.map(
    (_, lod) => new GrassMaterial(this.compute, lod),
  );
  private computeTask: ComputeTask;
  private monitoringReadback?: ReadbackBuffer;
  private drawingBufferSize = new Vector2();

  constructor() {
    this.validateRequiredFeatures();

    this.computeTask = graphics.createComputeTask({
      label: "Grass",
      init: this.compute.computeInit,
      update: [
        this.compute.computeResetInstanceCount,
        this.compute.computeUpdate,
        this.compute.computeCompact,
      ],
    });

    config.LOD_DRAW_PROFILES.forEach(({ segments }, lod) => {
      stage.mainScene.add(this.createMesh(segments, lod));
    });

    eventBus.on("engine-render-update", this.onEngineUpdate);

    debugGrass(uniforms, config, this.materials);
  }

  private validateRequiredFeatures() {
    if (graphics.renderer.hasFeature(INDIRECT_FIRST_INSTANCE_FEATURE)) {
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

  private onEngineUpdate = ({ player, delta }: State) => {
    uniforms.uPlayerPosition.value.copy(player.position);
    uniforms.uRenderCameraPosition.value.copy(stage.renderCamera.position);
    // inspection keeps the gameplay camera's lod decisions, like its culling.
    const camera = stage.playerCamera;
    graphics.renderer.getDrawingBufferSize(this.drawingBufferSize);
    uniforms.uLodPixelScale.value =
      camera.projectionMatrix.elements[5] * this.drawingBufferSize.y * 0.5;
    camera.getWorldDirection(uniforms.uLodViewDirection.value);
    uniforms.uLodNearPlane.value = camera.near;
    const wasGrounded = uniforms.uIsGrounded.value;
    uniforms.uIsGrounded.value = player.isGrounded;
    if (!this.computeTask.canUpdate) {
      uniforms.uTrailStart.value.set(player.position.x, player.position.z);
      this.computeTask.init();
      return;
    }

    // world wind updates every fourth frame; interpolate its force at render cadence.
    const windResponse = -Math.expm1(-delta / WIND_RESPONSE_SECONDS);
    uniforms.uDirectionalWind.value
      .multiplyScalar(1 - windResponse)
      .addScaledVector(
        wind.uDirection.value,
        wind.uIntensityDirectional.value * windResponse,
      );
    uniforms.uAmbientPhase.value += uniforms.uAmbientSpeed.value * delta;
    uniforms.uGustTravel.value.addScaledVector(
      wind.uDirection.value,
      uniforms.uGustTravelSpeed.value * delta,
    );

    const trailStart = uniforms.uTrailStart.value;
    const sweepX = player.position.x - trailStart.x;
    const sweepZ = player.position.z - trailStart.y;
    const sweepLengthSquared = sweepX * sweepX + sweepZ * sweepZ;
    const isSweepBroken =
      sweepLengthSquared > TRAIL_MAX_SWEEP * TRAIL_MAX_SWEEP;
    if (isSweepBroken || !wasGrounded || !player.isGrounded)
      trailStart.set(player.position.x, player.position.z);
    uniforms.uTrailDelta.value += delta;

    if (!this.computeTask.update()) return;

    trailStart.set(player.position.x, player.position.z);
    uniforms.uTrailDelta.value = 0;
    this.registerMonitoringProvider();
  };

  private registerMonitoringProvider() {
    if (!performanceMonitor.isEnabled) return;
    if (this.monitoringReadback) return;

    this.monitoringReadback = new ReadbackBuffer(INDIRECT_DRAW_BYTE_LENGTH);
    this.monitoringReadback.name = "grass.indirectDrawArguments";

    performanceMonitor.setGrassProvider(this.getMonitoringStatsAsync);
  }

  private getMonitoringStatsAsync = async (): Promise<GrassMonitoringStats> => {
    const monitoringReadback = this.monitoringReadback;

    if (!monitoringReadback) {
      throw new Error("[Grass] monitoring readback is not initialized");
    }

    try {
      const readback = await graphics.renderer.getArrayBufferAsync(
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
