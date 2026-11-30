import {
  BufferAttribute,
  InstancedMesh,
  MathUtils,
  type BufferGeometry,
  type Mesh,
} from "three";
import { texture } from "three/tsl";
import type { State } from "../../Game";
import { assets, eventBus, graphics, stage, wind } from "../../systems";
import type { ComputeTask } from "../../systems/rendering/ComputeTask";
import { createSpruceTreesColliders } from "./spruceTreesCollider";
import { SpruceTreesCompute } from "./SpruceTreesCompute";
import { uniforms } from "./spruceTreesConfig";
import { debugSpruceTrees } from "./spruceTreesDebug";
import {
  SpruceTreesBarkMaterial,
  SpruceTreesCanopyMaterial,
} from "./SpruceTreesMaterial";

const GUST_RESPONSE = 8;

const getBranchRoot = (parents: Uint32Array, vertex: number) => {
  let root = vertex;
  while (parents[root] !== root) {
    parents[root] = parents[parents[root]];
    root = parents[root];
  }
  return root;
};

const setBranchSway = (geometry: BufferGeometry) => {
  const { index } = geometry;
  const position = geometry.getAttribute("position");
  const windWeight = geometry.getAttribute("_windweight");
  if (!index || !windWeight)
    throw new Error("Spruce canopy requires indexed wind weights");

  const { count } = position;
  const parents = new Uint32Array(count);
  for (let vertex = 0; vertex < count; vertex++) parents[vertex] = vertex;
  const starts = parents.slice();
  const tips = parents.slice();

  // each indexed island is a card with its own root-to-tip wind weights
  for (let triangle = 0; triangle < index.count; triangle += 3) {
    const root = getBranchRoot(parents, index.getX(triangle));
    parents[getBranchRoot(parents, index.getX(triangle + 1))] = root;
    parents[getBranchRoot(parents, index.getX(triangle + 2))] = root;
  }
  for (let vertex = 0; vertex < count; vertex++) {
    const branch = getBranchRoot(parents, vertex);
    const weight = windWeight.getX(vertex);
    if (weight < windWeight.getX(starts[branch])) starts[branch] = vertex;
    if (weight > windWeight.getX(tips[branch])) tips[branch] = vertex;
  }
  const sway = new BufferAttribute(new Float32Array(count * 4), 4);
  for (let vertex = 0; vertex < count; vertex++) {
    const branch = getBranchRoot(parents, vertex);
    const start = starts[branch];
    const tip = tips[branch];
    const height = position.getY(start);
    const dx = position.getX(tip) - position.getX(start);
    const dz = position.getZ(tip) - position.getZ(start);
    const heading = Math.atan2(dz, dx);
    const length = Math.hypot(dx, position.getY(tip) - height, dz);
    const rate = 1.35 - Math.min(length / 8, 1) * 0.62;
    sway.setXYZW(
      vertex,
      Math.cos(heading),
      Math.sin(heading),
      rate,
      heading + height * 0.6,
    );
  }
  geometry.setAttribute("branchSway", sway);
};

export class SpruceTrees {
  private compute: SpruceTreesCompute;
  private computeTask: ComputeTask;

  constructor() {
    const { spruceModel, sprucePlacements } = assets.resources;
    const canopy = assets.getMesh("spruce-canopy", spruceModel);
    const bark = assets.getMesh("spruce-bark", spruceModel);
    const collider = assets.getObject("spruce-capsule-collider", spruceModel);
    setBranchSway(canopy.geometry);
    const { buffer, byteOffset, byteLength } = sprucePlacements;
    const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);

    this.compute = new SpruceTreesCompute(matrices, [
      bark.geometry,
      canopy.geometry,
    ]);
    this.computeTask = graphics.createComputeTask({
      label: "Spruce trees",
      update: [
        this.compute.computeResetInstanceCounts,
        this.compute.computeCull,
      ],
    });

    const barkMaterial = new SpruceTreesBarkMaterial();
    const canopyMaterial = new SpruceTreesCanopyMaterial(
      this.compute.visibleMatrices,
    );
    const barkMesh = this.createInstancedMesh(bark, barkMaterial, 0);
    const canopyMesh = this.createInstancedMesh(canopy, canopyMaterial, 1);
    stage.mainScene.add(barkMesh, canopyMesh);
    graphics.vsmPass.registerCaster(barkMesh);
    graphics.vsmPass.registerCaster(canopyMesh, {
      opacityNode: texture(assets.resources.spruceCanopyDiffuse).a,
    });

    createSpruceTreesColliders(collider.matrix, matrices);

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugSpruceTrees([barkMaterial, canopyMaterial]);
  }

  private onEngineUpdate = ({ delta }: State) => {
    const { value: gust } = uniforms.uCanopyWind;
    const { value: direction } = wind.uDirection;
    const { value: intensity } = wind.uIntensityDirectional;
    gust.set(
      MathUtils.damp(gust.x, direction.x * intensity, GUST_RESPONSE, delta),
      MathUtils.damp(gust.y, direction.y * intensity, GUST_RESPONSE, delta),
    );
    this.computeTask.update();
  };

  private createInstancedMesh(
    part: Mesh,
    material: SpruceTreesBarkMaterial | SpruceTreesCanopyMaterial,
    draw: number,
  ) {
    const { geometry } = part;
    const mesh = new InstancedMesh(geometry, material, 0);
    mesh.instanceMatrix = this.compute.visibleMatrices;
    mesh.count = this.compute.visibleMatrices.count;
    mesh.frustumCulled = false;
    geometry.setIndirect(
      this.compute.drawArgumentsAttribute,
      this.compute.getDrawArgumentsOffset(draw),
    );
    return mesh;
  }
}
