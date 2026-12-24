import { RigidBody, type Collider } from "@dimforge/rapier3d";
import { Quaternion, Vector3, type Object3D } from "three";
import { fixedStep } from "../loop/FixedStep";

export class BodyPose {
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  private readonly previousPosition = new Vector3();
  private readonly previousRotation = new Quaternion();

  constructor(
    private readonly source: RigidBody | Collider,
    private readonly object?: Object3D,
  ) {
    this.reset();
  }

  capture() {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    if (this.source instanceof RigidBody && this.source.isSleeping()) return;
    if (!this.source.isEnabled()) return;
    this.source.translation(this.position);
    this.source.rotation(this.rotation);
  }

  reset() {
    this.source.translation(this.position);
    this.source.rotation(this.rotation);
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
  }

  interpolate(position: Vector3, rotation?: Quaternion) {
    position.lerpVectors(
      this.previousPosition,
      this.position,
      fixedStep.progressToNextStep,
    );
    if (!rotation) return;
    rotation.slerpQuaternions(
      this.previousRotation,
      this.rotation,
      fixedStep.progressToNextStep,
    );
  }

  apply() {
    if (!this.object) return;
    const { position, quaternion } = this.object;
    this.interpolate(position, quaternion);
  }
}
