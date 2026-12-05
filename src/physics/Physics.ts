import {
  Collider,
  QueryFilterFlags,
  World,
  type ColliderDesc,
  type Ray,
  type RigidBody,
  type RigidBodyDesc,
} from "@dimforge/rapier3d";
import type { Vector3, Object3D, Quaternion } from "three";
import { FIXED_DELTA } from "../engine/loop/FixedStep";
import { BodyPose } from "./BodyPoses";

type RaycastOptions = {
  flags?: QueryFilterFlags;
  groups?: number;
  excludeBody?: RigidBody;
};

export class Physics {
  private world!: World;
  private readonly poses = new Map<RigidBody, BodyPose>();
  private colliderVersion = 0;
  private isDisposed = false;

  async initAsync() {
    await import("@dimforge/rapier3d");
    if (this.isDisposed) return;
    this.world = new World({ x: 0, y: -9.81, z: 0 });
    this.world.timestep = FIXED_DELTA;
  }

  get gravityY() {
    return this.world.gravity.y;
  }

  addBody(desc: RigidBodyDesc, colliderDescs: readonly ColliderDesc[] = []) {
    const body = this.world.createRigidBody(desc);
    for (const colliderDesc of colliderDescs)
      this.addCollider(colliderDesc, body);
    return body;
  }

  addCollider(desc: ColliderDesc, body?: RigidBody) {
    const collider = this.world.createCollider(desc, body);
    this.colliderVersion++;
    return collider;
  }

  removeCollider = (collider: Collider) => {
    this.world.removeCollider(collider, false);
    this.colliderVersion++;
  };

  removeBody(body: RigidBody) {
    this.poses.delete(body);
    this.world.removeRigidBody(body);
    this.colliderVersion++;
  }

  bindPose(body: RigidBody, object?: Object3D) {
    if (this.poses.has(body)) throw new Error("Body pose already bound");
    const pose = new BodyPose(body, object);
    this.poses.set(body, pose);
    return pose;
  }

  teleport(body: RigidBody, position: Vector3, rotation: Quaternion) {
    body.setTranslation(position, true);
    body.setRotation(rotation, true);
    this.poses.get(body)?.reset();
  }

  applyPoses(alpha: number) {
    for (const pose of this.poses.values()) pose.apply(alpha);
  }

  raycast(
    ray: Ray,
    maxDistance: number,
    { flags, groups, excludeBody }: RaycastOptions = {},
  ) {
    return this.world.castRay(
      ray,
      maxDistance,
      true,
      flags,
      groups,
      undefined,
      excludeBody,
    );
  }

  debugVertices(flags: QueryFilterFlags) {
    return this.world.debugRender(flags).vertices;
  }

  get colliderRevision() {
    return this.colliderVersion;
  }

  step() {
    this.world.step();
    for (const pose of this.poses.values()) pose.capture();
  }

  dispose() {
    if (this.isDisposed) return;
    this.isDisposed = true;
    this.poses.clear();
    this.world?.free();
  }
}

export const physics = new Physics();
