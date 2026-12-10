import {
  BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Vector2,
  type Vector3,
} from "three";
import { ReadbackBuffer } from "three/webgpu";
import { type GrassMonitoringStats } from "../../../engine/debug/monitoring/monitoringTypes";
import { renderDevice } from "../../../engine/render/RenderDevice";
import { stage } from "../../../engine/render/Stage";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { wind } from "../../Wind";
import {
  BLADE_COUNT,
  BLADE_HEIGHT,
  GrassCompute,
  INDIRECT_ARGS_STRIDE,
  INSTANCE_COUNT_INDEX,
  LOD_COUNT,
  LOD_DRAW_PROFILES,
  TRAIL_MAX_SWEEP,
  WIND_RESPONSE_SECONDS,
  grassUniforms,
} from "./GrassCompute";
import { GrassLighting, GrassMaterial } from "./GrassMaterial";
import { debugGrass } from "./grassDebug";

const UINT32_BYTE_SIZE = Uint32Array.BYTES_PER_ELEMENT;
const INDIRECT_DRAW_BYTE_LENGTH =
  LOD_COUNT * INDIRECT_ARGS_STRIDE * UINT32_BYTE_SIZE;

export class Grass {
  private compute;
  private materials: GrassMaterial[];
  private computeTask: ComputeTask;
  private monitoringReadback?: ReadbackBuffer;
  private hasDispatched = false;
  private drawingBufferSize = new Vector2();

  constructor(initialPosition: Vector3, lighting: GrassLighting) {
    this.compute = new GrassCompute();

    this.materials = LOD_DRAW_PROFILES.map(
      (_, lod) => new GrassMaterial(this.compute, lod, lighting),
    );
    grassUniforms.uPlayerPosition.value.copy(initialPosition);
    grassUniforms.uTrailStart.value.set(initialPosition.x, initialPosition.z);

    this.computeTask = new ComputeTask({
      label: "Grass",
      init: this.compute.computeInit,
      update: [
        this.compute.computeResetInstanceCount,
        this.compute.computeUpdate,
        this.compute.computeCompact,
      ],
    });

    computePass.add(this.computeTask, {
      phase: "terrain",
      afterUpdate: this.finishUpdate,
    });

    LOD_DRAW_PROFILES.forEach(({ segments }, lod) => {
      stage.mainScene.add(this.createMesh(segments, lod));
    });

    debugGrass();
  }

  private createMesh(segments: number, lod: number) {
    const geometry = new GrassBladeGeometry({
      nSegments: segments,
      bladeHeight: BLADE_HEIGHT,
    });

    geometry.instanceCount = BLADE_COUNT;

    const indirectByteOffset = lod * INDIRECT_ARGS_STRIDE * UINT32_BYTE_SIZE;

    geometry.setIndirect(
      this.compute.indirectDrawAttribute,
      indirectByteOffset,
    );

    const mesh = new Mesh(geometry, this.materials[lod]);
    mesh.frustumCulled = false;

    return mesh;
  }

  update(delta: number, playerPosition: Vector3, isGrounded: boolean) {
    grassUniforms.uPlayerPosition.value.copy(playerPosition);
    grassUniforms.uRenderCameraPosition.value.copy(
      stage.currentCamera.position,
    );
    const camera = stage.mainCamera;
    renderDevice.renderer.getDrawingBufferSize(this.drawingBufferSize);
    grassUniforms.uLodPixelScale.value =
      camera.projectionMatrix.elements[5] * this.drawingBufferSize.y * 0.5;
    camera.getWorldDirection(grassUniforms.uLodViewDirection.value);
    grassUniforms.uLodNearPlane.value = camera.near;
    const wasGrounded = grassUniforms.uIsGrounded.value;
    grassUniforms.uIsGrounded.value = isGrounded;
    if (!this.computeTask.canUpdate) {
      grassUniforms.uTrailStart.value.set(playerPosition.x, playerPosition.z);
      return;
    }

    const windResponse = -Math.expm1(-delta / WIND_RESPONSE_SECONDS);
    grassUniforms.uDirectionalWind.value
      .multiplyScalar(1 - windResponse)
      .addScaledVector(
        wind.uDirection.value,
        wind.uIntensityDirectional.value * windResponse,
      );
    grassUniforms.uAmbientPhase.value +=
      grassUniforms.uAmbientSpeed.value * delta;

    const trailStart = grassUniforms.uTrailStart.value;
    const sweepX = playerPosition.x - trailStart.x;
    const sweepZ = playerPosition.z - trailStart.y;
    const sweepLengthSquared = sweepX * sweepX + sweepZ * sweepZ;
    const isSweepBroken =
      sweepLengthSquared > TRAIL_MAX_SWEEP * TRAIL_MAX_SWEEP;
    if (isSweepBroken || !wasGrounded || !isGrounded)
      trailStart.set(playerPosition.x, playerPosition.z);
    grassUniforms.uTrailDelta.value += delta;
  }

  private finishUpdate = () => {
    const { x, z } = grassUniforms.uPlayerPosition.value;
    grassUniforms.uTrailStart.value.set(x, z);
    grassUniforms.uTrailDelta.value = 0;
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
      const readback = await renderDevice.renderer.getArrayBufferAsync(
        this.compute.indirectDrawAttribute,
        monitoringReadback,
      );
      const buffer = readback.buffer;

      if (!buffer) return;

      const drawArguments = new Uint32Array(buffer);
      const renderedPerLod = new Array<number>(LOD_COUNT);

      let rendered = 0;
      let renderedTriangles = 0;
      let allocatedTriangles = 0;

      for (let lod = 0; lod < LOD_COUNT; lod++) {
        const profile = LOD_DRAW_PROFILES[lod];

        const renderedBlades =
          drawArguments[lod * INDIRECT_ARGS_STRIDE + INSTANCE_COUNT_INDEX];

        const trianglesPerBlade = profile.indexCount / 3;

        renderedPerLod[lod] = renderedBlades;
        rendered += renderedBlades;
        renderedTriangles += renderedBlades * trianglesPerBlade;
        allocatedTriangles += BLADE_COUNT * trianglesPerBlade;
      }

      return {
        rendered,
        renderedPerLod,
        segmentsPerLod: LOD_DRAW_PROFILES.map(({ segments }) => segments),
        total: BLADE_COUNT,
        renderedTriangles,
        allocatedTriangles,
      };
    } finally {
      monitoringReadback.release();
    }
  };
}

type GrassBladeGeometryParams = {
  nSegments: number;
  bladeHeight: number;
};

const getBladeHalfWidth = (t: number) => {
  const baseGrow = Math.min(1, 0.4 + t * 3);
  const tipTaper = (1 - t) * (1 - t * 0.35);
  return 0.5 * baseGrow * tipTaper;
};

class GrassBladeGeometry extends InstancedBufferGeometry {
  constructor({ nSegments, bladeHeight }: GrassBladeGeometryParams) {
    super();

    const segments = Math.max(1, Math.floor(nSegments));

    const rowCount = segments;
    const vertexCount = rowCount * 2 + 1;
    const quadCount = Math.max(0, rowCount - 1);
    const indexCount = quadCount * 6 + 3;

    const positions = new Float32Array(vertexCount * 3);

    const uvs = new Float32Array(vertexCount * 2);

    const indices = new Uint16Array(indexCount);

    let indexOffset = 0;

    for (let row = 0; row < rowCount; row++) {
      const v = row / segments;
      const y = v * bladeHeight;
      const halfWidth = getBladeHalfWidth(v);

      const left = row * 2;
      const right = left + 1;

      positions[3 * left] = -halfWidth;
      positions[3 * left + 1] = y;

      positions[3 * right] = halfWidth;
      positions[3 * right + 1] = y;

      uvs[2 * left + 1] = v;
      uvs[2 * right] = 1;
      uvs[2 * right + 1] = v;

      if (row === 0) continue;

      const previousLeft = (row - 1) * 2;
      const previousRight = previousLeft + 1;

      indices[indexOffset++] = previousLeft;
      indices[indexOffset++] = previousRight;
      indices[indexOffset++] = right;
      indices[indexOffset++] = previousLeft;
      indices[indexOffset++] = right;
      indices[indexOffset++] = left;
    }

    const tip = rowCount * 2;

    positions[3 * tip + 1] = bladeHeight;

    uvs[2 * tip] = 0.5;
    uvs[2 * tip + 1] = 1;

    const lastLeft = (rowCount - 1) * 2;
    const lastRight = lastLeft + 1;

    indices[indexOffset++] = lastLeft;
    indices[indexOffset++] = lastRight;
    indices[indexOffset] = tip;

    this.setAttribute("position", new BufferAttribute(positions, 3));

    this.setAttribute("uv", new BufferAttribute(uvs, 2));

    this.setIndex(new BufferAttribute(indices, 1));
  }
}
