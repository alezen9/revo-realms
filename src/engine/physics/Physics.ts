import {
  Collider,
  QueryFilterFlags,
  World,
  type ColliderDesc,
  type Ray,
  type RigidBody,
  type RigidBodyDesc,
  type Shape,
} from "@dimforge/rapier3d";
import { Quaternion, type Object3D, type Vector3 } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../time/FixedStep";
import { BodyPose } from "./BodyPose";

const NO_ROTATION = Object.freeze(new Quaternion());

type QueryOptions = {
  flags?: QueryFilterFlags;
  groups?: number;
  excludeBody?: RigidBody;
};

export class Physics {
  private readonly world = new World({ x: 0, y: -9.81, z: 0 });
  private readonly poses = new Map<RigidBody | Collider, BodyPose>();
  colliderRevision = 0;

  constructor() {
    this.world.timestep = FIXED_DELTA_IN_SECONDS;
  }

  addBody(desc: RigidBodyDesc, colliderDescs: readonly ColliderDesc[] = []) {
    const body = this.world.createRigidBody(desc);
    for (const colliderDesc of colliderDescs)
      this.addCollider(colliderDesc, body);
    return body;
  }

  addCollider(desc: ColliderDesc, body?: RigidBody) {
    const collider = this.world.createCollider(desc, body);
    this.colliderRevision++;
    return collider;
  }

  bindPose(source: RigidBody | Collider, object?: Object3D) {
    const pose = new BodyPose(source, object);
    this.poses.set(source, pose);
    return pose;
  }

  teleport(body: RigidBody, position: Vector3, rotation: Quaternion) {
    body.setTranslation(position, true);
    body.setRotation(rotation, true);
    this.poses.get(body)?.reset();
  }

  interpolatePose(collider: Collider, position: Vector3, rotation: Quaternion) {
    const body = collider.parent();
    const bodyPose = body ? this.poses.get(body) : undefined;
    const pose = this.poses.get(collider) ?? bodyPose;
    if (pose) {
      pose.interpolate(position, rotation);
      return;
    }
    collider.translation(position);
    collider.rotation(rotation);
  }

  applyPoses() {
    for (const pose of this.poses.values()) pose.apply();
  }

  raycast(
    ray: Ray,
    maxDistance: number,
    { flags, groups, excludeBody }: QueryOptions = {},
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

  castShape(
    shape: Shape,
    position: Vector3,
    movement: Vector3,
    { flags, groups, excludeBody }: QueryOptions = {},
  ) {
    return this.world.castShape(
      position,
      NO_ROTATION,
      movement,
      shape,
      0,
      1,
      false,
      flags,
      groups,
      undefined,
      excludeBody,
    );
  }

  findNearest(
    point: Vector3,
    { flags, groups, excludeBody }: QueryOptions = {},
  ) {
    return this.world.projectPoint(
      point,
      true,
      flags,
      groups,
      undefined,
      excludeBody,
    );
  }

  visitTouching(
    shape: Shape,
    position: Vector3,
    visit: (collider: Collider) => boolean,
    { flags, groups, excludeBody }: QueryOptions = {},
  ) {
    this.world.intersectionsWithShape(
      position,
      NO_ROTATION,
      shape,
      visit,
      flags,
      groups,
      undefined,
      excludeBody,
    );
  }

  debugVertices(flags: QueryFilterFlags) {
    return this.world.debugRender(flags).vertices;
  }

  step() {
    this.world.step();
    for (const pose of this.poses.values()) pose.capture();
  }
}

export const physics = new Physics();
