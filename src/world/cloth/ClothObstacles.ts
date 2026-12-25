import {
  Ball,
  Capsule,
  Cuboid,
  Cylinder,
  QueryFilterFlags,
  type Collider,
  type Shape,
} from "@dimforge/rapier3d";
import { Quaternion, Vector3, Vector4, type Box3 } from "three";
import { cross, Fn, step, uniform, uniformArray, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";

const MAX_COUNT = 8;
const EPSILON = 1e-5;

export class ClothObstacles {
  readonly uCount = uniform(0, "uint");
  readonly uPaddingInMeters = uniform(0);
  // xyz -> center
  // w -> radius around the core
  private readonly centers = createVectors();
  // xyz -> half extents of the core
  // w -> unused
  private readonly cores = createVectors();
  // xyzw -> rotation
  private readonly rotations = createVectors();
  private readonly uCenters = uniformArray(this.centers, "vec4" as const);
  private readonly uCores = uniformArray(this.cores, "vec4" as const);
  private readonly uRotations = uniformArray(this.rotations, "vec4" as const);
  private readonly reachCenter = new Vector3();
  private readonly reachShape: Cuboid;
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();

  constructor(
    private readonly origin: Vector3,
    reach: Box3,
  ) {
    reach.getCenter(this.reachCenter).add(origin);
    const { x, y, z } = reach.getSize(new Vector3()).divideScalar(2);
    this.reachShape = new Cuboid(x, y, z);
  }

  update() {
    this.uCount.value = 0;
    physics.visitTouching(this.reachShape, this.reachCenter, this.addObstacle, {
      flags: QueryFilterFlags.EXCLUDE_SENSORS,
      groups: getCollisionGroups("cloth"),
    });
  }

  private addObstacle = (collider: Collider) => {
    const halfExtents = getHalfExtents(collider.shape);
    if (!halfExtents) return true;
    const { origin, position, rotation, uCount } = this;
    const index = uCount.value;
    const { x, y, z } = halfExtents;
    const radius = Math.min(x, y, z);
    physics.interpolatePose(collider, position, rotation);
    position.sub(origin);
    this.centers[index].set(position.x, position.y, position.z, radius);
    this.cores[index].set(x - radius, y - radius, z - radius, 0);
    this.rotations[index].set(rotation.x, rotation.y, rotation.z, rotation.w);
    uCount.value++;
    return uCount.value < MAX_COUNT;
  };

  // xyz -> way out of the obstacle
  // w -> 1 when touching
  getPush = Fn<[position: Node<"vec3">, index: Node<"uint">], Node<"vec4">>(
    ([position, index]) => {
      const obstacle = this.uCenters.element(index);
      const core = this.uCores.element(index).xyz;
      const rotation = this.uRotations.element(index).toVar();
      const inverseRotation = vec4(rotation.xyz.negate(), rotation.w);

      const fromCenter = position.sub(obstacle.xyz);
      const localPosition = rotateVector(fromCenter, inverseRotation).toVar();
      const nearestInCore = localPosition.clamp(core.negate(), core);
      const localFromCore = localPosition.sub(nearestInCore);
      const fromCore = rotateVector(localFromCore, rotation).toVar();

      const distance = fromCore.length().max(EPSILON).toVar();
      const radius = obstacle.w.add(this.uPaddingInMeters);
      const pushRatio = radius.div(distance).sub(1).max(0);
      const isTouching = step(distance, radius);
      return vec4(fromCore.mul(pushRatio), isTouching);
    },
  );
}

const createVectors = () =>
  Array.from({ length: MAX_COUNT }, () => new Vector4());

const getHalfExtents = (shape: Shape) => {
  if (shape instanceof Cuboid) return shape.halfExtents;
  if (shape instanceof Ball) {
    const { radius } = shape;
    return { x: radius, y: radius, z: radius };
  }
  if (shape instanceof Capsule) {
    const { radius, halfHeight } = shape;
    return { x: radius, y: halfHeight + radius, z: radius };
  }
  if (shape instanceof Cylinder) {
    const { radius, halfHeight } = shape;
    return { x: radius, y: halfHeight, z: radius };
  }
};

const rotateVector = Fn<
  [vector: Node<"vec3">, rotation: Node<"vec4">],
  Node<"vec3">
>(([vector, rotation]) => {
  const turn = cross(rotation.xyz, vector).add(vector.mul(rotation.w));
  return vector.add(cross(rotation.xyz, turn).mul(2));
});
