import { Box3, Mesh, PlaneGeometry, Sphere, Vector3 } from "three";
import { positionLocal } from "three/tsl";
import { type State } from "../../../Game";
import { assets, eventBus, landmarks, graphics, stage } from "../../../systems";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import { VSMReceiverStandardMaterial } from "../../../systems/vsm/VSMReceiverMaterials";
import { UP } from "../../axes";
import { placeAtAnchor } from "../placeAtAnchor";
import { config, uniforms } from "./flag/expedition33FlagConfig";
import { Expedition33FlagCompute } from "./flag/Expedition33FlagCompute";
import { getParticlePositionAtPlanePosition } from "./flag/data";
import { createExpedition33FlagCollider } from "./expedition33FlagCollider";
import { Expedition33FlagMaterial } from "./flag/Expedition33FlagMaterial";
import { Expedition33Petals } from "./petals/Expedition33Petals";
import { debugExpedition33Flag } from "./expedition33FlagDebug";

const {
  SEGMENTS_X,
  SEGMENTS_Y,
  TETHER_SLACK,
  SIM_DISTANCE_SQUARED,
  MAX_CATCH_UP_SECONDS,
  STEP_SECONDS,
} = config;

export class Expedition33Flag {
  private compute = new Expedition33FlagCompute();
  private flagMaterial = new Expedition33FlagMaterial(this.compute);
  private staffMaterial = new VSMReceiverStandardMaterial({
    color: 0x8a8f98,
    metalness: 0.9,
    roughness: 0.35,
  });
  private computeTask: ComputeTask;
  private petals: Expedition33Petals;
  private origin = new Vector3();
  private pendingSeconds = 0;
  private isPlayerNear = false;

  constructor() {
    const { expedition33FlagModel } = assets.resources;
    const staff = assets.getMesh("expedition-33-staff", expedition33FlagModel);
    const flag = assets.getMesh("expedition-33-flag", expedition33FlagModel);
    const staffBounds = getModelBounds(staff);
    const flagBounds = getModelBounds(flag);
    placeAtAnchor("expedition-33-flag", [staff]);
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
    uniforms.uOrigin.value.copy(this.origin);
    const staffAxis = UP.clone().applyQuaternion(staff.quaternion);
    uniforms.uStaffAxis.value.copy(staffAxis);

    this.styleStaff(staff);
    stage.mainScene.add(staff, this.createFlag());
    createExpedition33FlagCollider(
      this.origin,
      staff.quaternion,
      staffAxis,
      staffSize,
    );

    this.computeTask = graphics.createComputeTask({
      label: "Expedition33",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
    });
    this.computeTask.init();
    this.petals = new Expedition33Petals(this.compute, this.origin);
    debugExpedition33Flag([
      this.staffMaterial,
      this.flagMaterial,
      this.petals.material,
    ]);

    landmarks.register({
      name: "Expedition 33",
      icon: "flag",
      position: this.origin,
      arrivalRadius: 15,
    });

    eventBus.on("engine-render-update", this.onEngineUpdate);
    eventBus.on("engine-render-update-throttle-64x", this.onGateUpdate);
  }

  private styleStaff(staff: Mesh) {
    staff.material = this.staffMaterial;
    graphics.vsmPass.registerCaster(staff);
  }

  private createFlag() {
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
      this.compute.data1,
      positionLocal,
    );
    graphics.vsmPass.registerCaster(flag, {
      type: "dynamic",
      positionNode: particlePosition,
    });
    return flag;
  }

  private onGateUpdate = ({ player }: State) => {
    this.isPlayerNear =
      player.position.distanceToSquared(this.origin) < SIM_DISTANCE_SQUARED;
  };

  private onEngineUpdate = ({ delta, player }: State) => {
    this.petals.update(delta, this.isPlayerNear);
    if (!this.isPlayerNear) return;
    if (!this.computeTask.canUpdate) return;

    this.pendingSeconds = Math.min(
      this.pendingSeconds + delta,
      MAX_CATCH_UP_SECONDS,
    );
    const stepCount = Math.floor(this.pendingSeconds / STEP_SECONDS);
    if (stepCount === 0) return;
    this.pendingSeconds -= stepCount * STEP_SECONDS;

    uniforms.uStepCount.value = stepCount;
    uniforms.uPlayerLocalPosition.value.copy(player.position).sub(this.origin);
    uniforms.uPlayerRadius.value = player.radius;
    this.computeTask.request();
  };
}

const getModelBounds = (mesh: Mesh) => {
  mesh.geometry.computeBoundingBox();
  const { boundingBox } = mesh.geometry;
  if (!boundingBox) throw new Error(`"${mesh.name}" has no bounds`);
  return boundingBox.clone().applyMatrix4(mesh.matrix);
};
