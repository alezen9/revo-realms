import type { RigidBody } from "@dimforge/rapier3d";
import { Quaternion, Vector3, type Object3D } from "three";

export class BodyPose {
  readonly position = new Vector3();
  readonly rotation = new Quaternion();
  private readonly previousPosition = new Vector3();
  private readonly previousRotation = new Quaternion();

  constructor(
    private readonly body: RigidBody,
    private readonly object?: Object3D,
  ) {
    this.reset();
  }

  capture() {
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
    if (this.body.isSleeping() || !this.body.isEnabled()) return;
    this.body.translation(this.position);
    this.body.rotation(this.rotation);
  }

  reset() {
    this.body.translation(this.position);
    this.body.rotation(this.rotation);
    this.previousPosition.copy(this.position);
    this.previousRotation.copy(this.rotation);
  }

  interpolate(alpha: number, position: Vector3, rotation?: Quaternion) {
    position.lerpVectors(this.previousPosition, this.position, alpha);
    if (!rotation) return;
    rotation.slerpQuaternions(this.previousRotation, this.rotation, alpha);
  }

  apply(alpha: number) {
    if (!this.object) return;
    const { position, quaternion } = this.object;
    this.interpolate(alpha, position, quaternion);
  }
}
