import { ColliderDesc } from "@dimforge/rapier3d";
import { Box3, DoubleSide, Mesh, PlaneGeometry, Sphere, Vector3 } from "three";
import {
  faceDirection,
  float,
  positionLocal,
  step,
  texture,
  transformNormalToView,
  uv,
  varying,
  vec2,
  vertexIndex,
} from "three/tsl";
import { placeAtAnchor } from "../placeAtAnchor";
import {
  Expedition33FlagCompute,
  getParticleNormal,
  getParticlePositionAtPlanePosition,
  SEGMENTS_X,
  SEGMENTS_Y,
  STEP_SECONDS,
  TETHER_SLACK,
  uniforms,
} from "./Expedition33FlagCompute";
import { Expedition33Petals } from "./Expedition33Petals";
import { petalUniforms } from "./Expedition33PetalsCompute";
import { UP } from "../../axes";
import { RevoLambertMaterial } from "../../../engine/render/materials/RevoLambertMaterial";
import { RevoStandardMaterial } from "../../../engine/render/materials/RevoStandardMaterial";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { physics } from "../../../engine/physics/Physics";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { debugPanel } from "../../../engine/debug/DebugPanel";

const SIM_DISTANCE_SQUARED = 80 * 80;
const MAX_CATCH_UP_SECONDS = 1 / 30;

export class Expedition33Flag {
  private readonly compute = new Expedition33FlagCompute();
  private readonly petals: Expedition33Petals;
  private readonly origin = new Vector3();
  private pendingSeconds = 0;

  constructor() {
    const { expedition33FlagModel } = assets.resources;
    const staff = assets
      .getMesh("expedition-33-staff", expedition33FlagModel)
      .clone(false);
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
    const staffAxis = UP.clone().applyQuaternion(staff.quaternion);
    uniforms.uStaffAxis.value.copy(staffAxis);

    staff.material = new RevoStandardMaterial({
      color: 0x8a8f98,
      metalness: 0.9,
      roughness: 0.35,
    });
    stage.mainScene.add(staff);
    shadowCasters.add(staff);

    // physics
    const staffHalfHeight = staffSize.y / 2;
    const staffCenter = this.origin
      .clone()
      .addScaledVector(staffAxis, staffHalfHeight);
    const staffColliderDesc = ColliderDesc.cylinder(
      staffHalfHeight,
      staffSize.x / 2,
    )
      .setTranslation(...staffCenter.toArray())
      .setRotation(staff.quaternion)
      .setRestitution(0.4);
    physics.addCollider(staffColliderDesc);

    // cloth
    const task = new ComputeTask({
      label: "Expedition33",
      init: this.compute.computeInit,
      update: this.compute.computeUpdate,
    });
    computePass.add(task, {
      phase: "simulation",
      shouldUpdate: this.hasSteps,
    });
    this.createFlag();
    this.petals = new Expedition33Petals(this.origin, this.compute.data1);

    this.debug();
  }

  private createFlag() {
    const geometry = new PlaneGeometry(1, 1, SEGMENTS_X, SEGMENTS_Y);
    const attachTop = uniforms.uAttachTop.value;
    const reach = uniforms.uFlagWidth.value * TETHER_SLACK;
    const flagBottom = attachTop - uniforms.uFlagHeight.value;
    const bounds = new Box3(
      new Vector3(-reach, flagBottom - reach, -reach),
      new Vector3(reach, attachTop, reach),
    );
    geometry.boundingBox = bounds;
    geometry.boundingSphere = bounds.getBoundingSphere(new Sphere());
    const material = new Expedition33FlagMaterial(this.compute);
    const flag = new Mesh(geometry, material);
    flag.position.copy(this.origin);
    stage.mainScene.add(flag);

    const particlePosition = getParticlePositionAtPlanePosition(
      this.compute.data1,
      positionLocal,
    );
    shadowCasters.add(flag, {
      isDynamic: true,
      positionNode: particlePosition,
    });
  }

  update(delta: number, playerPosition: Vector3, playerRadius: number) {
    const isPlayerNear =
      playerPosition.distanceToSquared(this.origin) < SIM_DISTANCE_SQUARED;
    this.petals.update(delta, isPlayerNear);
    uniforms.uStepCount.value = 0;
    if (!isPlayerNear) return;

    this.pendingSeconds = Math.min(
      this.pendingSeconds + delta,
      MAX_CATCH_UP_SECONDS,
    );
    const stepCount = Math.floor(this.pendingSeconds / STEP_SECONDS);
    this.pendingSeconds -= stepCount * STEP_SECONDS;
    uniforms.uStepCount.value = stepCount;
    uniforms.uPlayerLocalPosition.value.copy(playerPosition).sub(this.origin);
    uniforms.uPlayerRadius.value = playerRadius;
  }

  private hasSteps = () => uniforms.uStepCount.value > 0;

  private debug() {
    const folder = debugPanel.landmarks.addFolder({
      title: "Expedition 33",
      expanded: false,
    });
    const cloth = folder.addFolder({
      title: "Cloth simulation",
      expanded: false,
    });
    const material = folder.addFolder({ title: "Flag", expanded: false });
    cloth.addBinding(uniforms.uWindStrength, "value", {
      label: "Wind strength",
      min: 0,
      max: 2,
    });
    cloth.addBinding(uniforms.uWindSpeed, "value", {
      label: "Wind speed",
      min: 0,
      max: 20,
    });
    cloth.addBinding(uniforms.uDrag, "value", {
      label: "Drag",
      min: 0,
      max: 10,
    });
    cloth.addBinding(uniforms.uLift, "value", {
      label: "Lift",
      min: 0,
      max: 10,
    });
    cloth.addBinding(uniforms.uGustStrength, "value", {
      label: "Gust strength",
      min: 0,
      max: 1,
    });
    cloth.addBinding(uniforms.uGustSpeed, "value", {
      label: "Gust speed",
      min: 0,
      max: 1,
    });
    cloth.addBinding(uniforms.uGravity, "value", {
      label: "Gravity",
      min: 0,
      max: 20,
    });
    cloth.addBinding(uniforms.uDamping, "value", {
      label: "Damping",
      min: 0,
      max: 8,
    });
    cloth.addBinding(uniforms.uCollisionPadding, "value", {
      label: "Collision padding",
      min: 0,
      max: 1,
    });
    material.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 6,
    });
    material.addBinding(uniforms.uEmissive, "value", {
      label: "Emissive",
      min: 0,
      max: 40,
    });

    const petals = folder.addFolder({ title: "Petals", expanded: false });
    petals.addBinding(petalUniforms.uCalmShedRate, "value", {
      label: "Calm shed rate",
      min: 0,
      max: 0.1,
    });
    petals.addBinding(petalUniforms.uWindShedRate, "value", {
      label: "Wind shed rate",
      min: 0,
      max: 0.5,
    });
    petals.addBinding(petalUniforms.uFallSpeed, "value", {
      label: "Fall speed",
      min: 0,
      max: 3,
    });
    petals.addBinding(petalUniforms.uWindSpeed, "value", {
      label: "Wind speed",
      min: 0,
      max: 10,
    });
    petals.addBinding(petalUniforms.uSway, "value", {
      label: "Sway",
      min: 0,
      max: 3,
    });
    petals.addBinding(petalUniforms.uSpin, "value", {
      label: "Spin",
      min: 0,
      max: 6,
    });
    petals.addBinding(petalUniforms.uAirDrag, "value", {
      label: "Air drag",
      min: 0.1,
      max: 6,
    });
    petals.addBinding(petalUniforms.uSize, "value", {
      label: "Size",
      min: 0.05,
      max: 0.6,
      step: 0.01,
    });
    petals.addBinding(petalUniforms.uWhiteShare, "value", {
      label: "White share",
      min: 0,
      max: 1,
      step: 0.01,
    });
    petals.addBinding(petalUniforms.uBordeaux, "value", {
      label: "Bordeaux",
      view: "color",
      color: { type: "float" },
    });
    petals.addBinding(petalUniforms.uWhite, "value", {
      label: "White",
      view: "color",
      color: { type: "float" },
    });
  }
}

class Expedition33FlagMaterial extends RevoLambertMaterial {
  constructor(compute: Expedition33FlagCompute) {
    super();
    this.side = DoubleSide;

    const positions = compute.data1;
    this.positionNode = positions.element(vertexIndex).xyz;

    const normal = getParticleNormal(positions, vertexIndex);
    const normalView = varying(transformNormalToView(normal));
    this.normalNode = normalView.normalize().mul(faceDirection);

    const flagUv = uv();
    const flippedV = float(1).sub(flagUv.y);
    const designUv = vec2(flagUv.x, flippedV);
    const design = texture(assets.resources.expedition33FlagDiffuse, designUv);
    const brightestChannel = design.r.max(design.g).max(design.b);
    const isGold = step(0.25, brightestChannel);
    this.colorNode = design.rgb.mul(uniforms.uDiffuseScale);

    this.emissiveNode = design.rgb.mul(isGold.mul(uniforms.uEmissive));
  }
}

const getModelBounds = (mesh: Mesh) => {
  mesh.geometry.computeBoundingBox();
  const bounds = mesh.geometry.boundingBox ?? new Box3();
  return bounds.clone().applyMatrix4(mesh.matrix);
};
