import {
  Float32BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  Vector2,
  Vector3,
} from "three";
import type { GrassMonitoringStats } from "../../../engine/debug/monitoring/monitoringTypes";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { renderDevice } from "../../../engine/render/RenderDevice";
import { stage } from "../../../engine/render/Stage";
import {
  LOD_SEGMENTS,
  BLADES_PER_LOD,
  DRAW_ARGUMENTS,
  GrassCompute,
  INSTANCE_COUNT,
} from "./GrassCompute";
import { debugGrass } from "./grassDebug";
import { GrassMaterial } from "./GrassMaterial";
import { trail } from "./Trail";

export class Grass {
  private readonly compute = new GrassCompute();
  private readonly viewDirection = new Vector3();
  private readonly drawingBufferSize = new Vector2();

  constructor() {
    computePass.add(trail);
    computePass.add(this.compute);
    const geometry = createBladeGeometry(this.compute);
    const mesh = new Mesh(geometry, new GrassMaterial(this.compute));
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);
    debugGrass();
  }

  update() {
    const { mainCamera } = stage;
    renderDevice.renderer.getDrawingBufferSize(this.drawingBufferSize);
    const focalLength = mainCamera.projectionMatrix.elements[5];
    this.compute.uPixelsPerRadian.value =
      focalLength * this.drawingBufferSize.y * 0.5;
    mainCamera.getWorldDirection(this.viewDirection);
    this.compute.uViewDirectionXZ.value
      .set(this.viewDirection.x, this.viewDirection.z)
      .normalize();
  }

  readMonitoringStats = async (): Promise<GrassMonitoringStats> => {
    const buffer = await renderDevice.renderer.getArrayBufferAsync(
      this.compute.drawArguments,
    );
    const drawArguments = new Uint32Array(buffer);
    const renderedPerLod: number[] = [];
    let rendered = 0;
    let renderedTriangles = 0;
    for (const [lod, segments] of LOD_SEGMENTS.entries()) {
      const bladeCount = drawArguments[lod * DRAW_ARGUMENTS + INSTANCE_COUNT];
      renderedPerLod.push(bladeCount);
      rendered += bladeCount;
      renderedTriangles += bladeCount * (segments * 2 - 1);
    }
    return {
      rendered,
      renderedPerLod,
      segmentsPerLod: LOD_SEGMENTS,
      total: LOD_SEGMENTS.length * BLADES_PER_LOD,
      renderedTriangles,
    };
  };
}

// all LODs share one geometry, 1 meter tall and wide, each LOD is its own draw
const createBladeGeometry = (compute: GrassCompute) => {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const drawOffsets: number[] = [];
  for (const [lod, segments] of LOD_SEGMENTS.entries()) {
    const firstVertex = uvs.length / 2;
    const firstIndex = indices.length;
    const firstBlade = lod * BLADES_PER_LOD;
    addBladeRows(segments, positions, uvs);
    addBladeTriangles(segments, indices);
    const indexCount = indices.length - firstIndex;
    const drawArguments = [indexCount, 0, firstIndex, firstVertex, firstBlade];
    const drawOffset = lod * DRAW_ARGUMENTS;
    compute.drawArguments.array.set(drawArguments, drawOffset);
    drawOffsets.push(drawOffset * Uint32Array.BYTES_PER_ELEMENT);
  }
  const geometry = new InstancedBufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.setIndirect(compute.drawArguments, drawOffsets);
  return geometry;
};

const addBladeRows = (segments: number, positions: number[], uvs: number[]) => {
  for (let row = 0; row < segments; row++) {
    const along = row / segments;
    const widening = Math.min(1, 0.4 + along * 3);
    const tapering = (1 - along) * (1 - along * 0.35);
    const halfWidth = 0.5 * widening * tapering;
    positions.push(-halfWidth, along, 0, halfWidth, along, 0);
    uvs.push(0, along, 1, along);
  }
  positions.push(0, 1, 0);
  uvs.push(0.5, 1);
};

const addBladeTriangles = (segments: number, indices: number[]) => {
  const tip = segments * 2;
  for (let left = 0; left < tip - 2; left += 2) {
    const [right, nextLeft, nextRight] = [left + 1, left + 2, left + 3];
    indices.push(left, right, nextRight, left, nextRight, nextLeft);
  }
  indices.push(tip - 2, tip - 1, tip);
};
