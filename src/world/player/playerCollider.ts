import {
  ActiveEvents,
  CoefficientCombineRule,
  ColliderDesc,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import type { Physics } from "../../physics/Physics";
import {
  getCollisionGroups,
  RevoColliderType,
} from "../../physics/colliderTypes";
import { playerConfig as config } from "./playerConfig";

export const createPlayerCollider = (physics: Physics) => {
  const { x, y, z } = config.PLAYER_INITIAL_POSITION;
  const rigidBodyDesc = RigidBodyDesc.dynamic()
    .setTranslation(x, y, z)
    .setAngularDamping(config.ANGULAR_DAMPING_IN_INVERSE_SECONDS);
  const rigidBody = physics.addBody(rigidBodyDesc);
  const colliderDesc = createColliderDesc();
  const collider = physics.addCollider(colliderDesc, rigidBody);
  collider.userData = { type: RevoColliderType.Player };
  return { rigidBody, collider };
};

const createColliderDesc = () => {
  const collisionGroups = getCollisionGroups("player");
  return ColliderDesc.ball(config.RADIUS_IN_METERS)
    .setRestitution(config.RESTITUTION)
    .setRestitutionCombineRule(CoefficientCombineRule.Average)
    .setFriction(config.FRICTION)
    .setFrictionCombineRule(CoefficientCombineRule.Min)
    .setMass(config.MASS_IN_KILOGRAMS)
    .setCollisionGroups(collisionGroups)
    .setActiveEvents(ActiveEvents.COLLISION_EVENTS);
};
