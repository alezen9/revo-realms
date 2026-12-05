import type { Assets } from "../../../assets/Assets";
import type { Wind } from "../../Wind";
import type { Stage } from "../../../engine/render/Stage";
import type { DebugPanel } from "../../../tooling/debug/DebugPanel";
import type { Physics } from "../../../physics/Physics";
import { Box3, Mesh, PlaneGeometry, Sphere, Vector3 } from "three";
import { positionLocal } from "three/tsl";

import {
  type ComputeTask,
  createComputeTask,
} from "../../../engine/render/compute/ComputeTask";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { UP } from "../../axes";
import { placeAtAnchor } from "../placeAtAnchor";
import { config, uniforms } from "./flag/expedition33FlagConfig";
import { Expedition33FlagCompute } from "./flag/Expedition33FlagCompute";
import { getParticlePositionAtPlanePosition } from "./flag/data";
import { createExpedition33FlagCollider } from "./expedition33FlagCollider";
import { Expedition33FlagMaterial } from "./flag/Expedition33FlagMaterial";
import { Expedition33Petals } from "./petals/Expedition33Petals";
import { debugExpedition33Flag } from "./expedition33FlagDebug";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { vsmCasters } from "../../../engine/render/shadows/casters/VSMCasters";

const {
  SEGMENTS_X,
  SEGMENTS_Y,
  TETHER_SLACK,
  SIM_DISTANCE_SQUARED,
  MAX_CATCH_UP_SECONDS,
  STEP_SECONDS,
} = config;

type Expedition33FlagDependencies = {
  assets: Assets;
  wind: Wind;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
};

export class Expedition33Flag {
  private readonly disposers: VoidFunction[] = [];

  private readonly compute;
  private readonly flagMaterial: Expedition33FlagMaterial;
  private readonly computeTask: ComputeTask<{
    particlePositions: Expedition33FlagCompute["data1"];
  }>;
  private petals: Expedition33Petals;
  private origin = new Vector3();
  private pendingSeconds = 0;
  private hasPendingStep = false;

  constructor({
    assets,
    wind,
    stage,
    debugPanel,
    physicsWorld,
  }: Expedition33FlagDependencies) {
    this.compute = new Expedition33FlagCompute(assets, wind);
    const staffMaterial = new RevoStandardMaterial(atmosphere, {
      color: 0x8a8f98,
      metalness: 0.9,
      roughness: 0.35,
    });

    const { expedition33FlagModel, expedition33FlagDiffuse } = assets.resources;
    const staff = assets
      .getMesh("expedition-33-staff", expedition33FlagModel)
      .clone(false);
    const flag = assets.getMesh("expedition-33-flag", expedition33FlagModel);
    const staffBounds = getModelBounds(staff);
    const flagBounds = getModelBounds(flag);
    placeAtAnchor(assets, "expedition-33-flag", [staff]);
    const anchorScale = staff.scale.x;
    const staffSize = staffBounds
      .getSize(new Vector3())
      .multiplyScalar(anchorScale);
    const flagSize = flagBounds
      .getSize(new Vector3())
      .multiplyScalar(anchorScale);
    uniforms.uFlagWidth.value = flagSize.x;
    uniforms.uFlagHeight.value = flagSize.y;
    uniforms.uAttachTop.value =
      (flagBounds.max.y - staffBounds.min.y) * anchorScale;

    this.origin.copy(staff.position);
    const staffAxis = UP.clone().applyQuaternion(staff.quaternion);
    uniforms.uStaffAxis.value.copy(staffAxis);

    staff.material = staffMaterial;
    this.disposers.push(staffMaterial.dispose.bind(staffMaterial));
    stage.mainScene.add(staff);
    this.disposers.push(staff.removeFromParent.bind(staff));
    this.disposers.push(
      vsmCasters.registerMesh(staff, { id: "expedition-33-staff" }),
    );
    const physicsCollider = createExpedition33FlagCollider(
      physicsWorld,
      this.origin,
      staff.quaternion,
      staffAxis,
      staffSize,
    );
    this.disposers.push(
      physicsWorld.removeCollider.bind(physicsWorld, physicsCollider),
    );

    this.computeTask = createComputeTask({
      label: "Expedition33",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
      outputs: { particlePositions: this.compute.data1 },
      resources: this.compute.resources,
    });
    const { particlePositions } = this.computeTask.outputs;
    this.flagMaterial = new Expedition33FlagMaterial(
      atmosphere,
      particlePositions,
      expedition33FlagDiffuse,
    );
    this.createFlag(stage);
    this.disposers.push(
      computePass.add(this.computeTask, {
        phase: "simulation",
        shouldUpdate: this.consumePendingStep,
      }),
    );
    this.petals = new Expedition33Petals(
      wind,
      stage,
      this.compute,
      this.origin,
    );
    this.disposers.push(this.petals.dispose.bind(this.petals));
    const folder = debugExpedition33Flag(debugPanel);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  private createFlag(stage: Stage) {
    const geometry = new PlaneGeometry(1, 1, SEGMENTS_X, SEGMENTS_Y);
    const attachTop = uniforms.uAttachTop.value;
    const reach = uniforms.uFlagWidth.value * TETHER_SLACK;
    const bounds = new Box3(
      new Vector3(
        -reach,
        attachTop - uniforms.uFlagHeight.value - reach,
        -reach,
      ),
      new Vector3(reach, attachTop, reach),
    );
    geometry.boundingBox = bounds;
    geometry.boundingSphere = bounds.getBoundingSphere(new Sphere());
    const flag = new Mesh(geometry, this.flagMaterial);
    flag.position.copy(this.origin);

    const particlePosition = getParticlePositionAtPlanePosition(
      this.computeTask.outputs.particlePositions,
      positionLocal,
    );
    this.disposers.push(geometry.dispose.bind(geometry));
    this.disposers.push(this.flagMaterial.dispose.bind(this.flagMaterial));
    stage.mainScene.add(flag);
    this.disposers.push(flag.removeFromParent.bind(flag));
    this.disposers.push(
      vsmCasters.registerMesh(flag, {
        id: "expedition-33-flag",
        castsShadow: true,
        type: "dynamic",
        positionNode: particlePosition,
      }),
    );
  }

  private consumePendingStep = () => {
    const hasPendingStep = this.hasPendingStep;
    this.hasPendingStep = false;
    return hasPendingStep;
  };

  update = (delta: number, playerPosition: Vector3, playerRadius: number) => {
    const isPlayerNear =
      playerPosition.distanceToSquared(this.origin) < SIM_DISTANCE_SQUARED;
    this.petals.update(delta, isPlayerNear);
    if (!isPlayerNear) return;
    if (!this.computeTask.canUpdate) return;

    this.pendingSeconds = Math.min(
      this.pendingSeconds + delta,
      MAX_CATCH_UP_SECONDS,
    );
    const stepCount = Math.floor(this.pendingSeconds / STEP_SECONDS);
    if (stepCount === 0) return;
    this.pendingSeconds -= stepCount * STEP_SECONDS;

    uniforms.uStepCount.value = stepCount;
    uniforms.uPlayerLocalPosition.value.copy(playerPosition).sub(this.origin);
    uniforms.uPlayerRadius.value = playerRadius;
    this.hasPendingStep = true;
  };
}

const getModelBounds = (mesh: Mesh) => {
  mesh.geometry.computeBoundingBox();
  const { boundingBox } = mesh.geometry;
  if (!boundingBox) throw new Error(`"${mesh.name}" has no bounds`);
  return boundingBox.clone().applyMatrix4(mesh.matrix);
};
