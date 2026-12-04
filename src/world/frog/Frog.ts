import type { Assets } from "../../assets/Assets";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import type { BodyPose } from "../../physics/BodyPoses";
import type { Physics } from "../../physics/Physics";
import type { FrogSpots } from "../FrogSpots";
import {
  ColliderDesc,
  QueryFilterFlags,
  Ray,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import {
  type AnimationAction,
  AnimationClip,
  AnimationMixer,
  Group,
  LoopOnce,
  MathUtils,
  Mesh,
  type SphereGeometry,
  Vector3,
} from "three";

import { getCollisionGroups } from "../../physics/colliderTypes";
import type { Water } from "../water/Water";
import { isWaterAt } from "../water/waterMask";
import type { WaterRipples } from "../water/WaterRipples";
import type { FrogMaterial } from "./FrogMaterial";
import { config, motion } from "./frogsConfig";

const {
  JUMP_CLIP,
  ARC_HEIGHT_PER_METER,
  DIVE_DEPTH,
  GROUND_RAY_HEIGHT,
  KICK_SPEED,
  KICK_RAY_REACH,
  COLLIDER_RADIUS,
  COLLIDER_HEIGHT,
} = config;

type FrogTraits = (typeof config)["BIG_FROG"];

type FrogState = "hidden" | "sitting" | "leaping";

type FrogDependencies = {
  assets: Assets;
  graphics: Graphics;
  stage: Stage;
  physicsWorld: Physics;
  frogSpots: FrogSpots;
};

export class Frog {
  readonly root = new Group();
  readonly size: number;
  readonly maxLeap: number;
  private state: FrogState = "hidden";
  private spotId: number | null = null;
  private readonly pose: BodyPose;
  private previousYaw = 0;
  private physicsYaw = 0;
  private takeoff = new Vector3();
  private landing = new Vector3();
  private takeoffYaw = 0;
  private arcHeight = 0;
  private shadow: Mesh;
  private body: RigidBody;
  private mixer: AnimationMixer;
  private idle: AnimationAction;
  private jump: AnimationAction;
  private ripples: WaterRipples;
  private surfaceHeight: number;
  private kick = new Vector3();
  private downwardRay = new Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  private readonly assets: Assets;
  private readonly graphics: Graphics;
  private readonly physicsWorld: Physics;
  private readonly frogSpots: FrogSpots;

  constructor(
    { assets, graphics, stage, physicsWorld, frogSpots }: FrogDependencies,
    { size, maxLeap }: FrogTraits,
    material: FrogMaterial,
    shadowGeometry: SphereGeometry,
    water: Water,
  ) {
    this.assets = assets;
    this.graphics = graphics;
    this.physicsWorld = physicsWorld;
    this.frogSpots = frogSpots;

    this.size = size;
    this.maxLeap = maxLeap;
    this.ripples = water.ripples;
    this.surfaceHeight = water.surfaceHeight;

    const { frogModel } = assets.resources;
    const model = frogModel.scene.clone();
    const mesh = model.getObjectByName("Frog");
    const idleClip = AnimationClip.findByName(frogModel.animations, "Idle");
    const jumpClip = AnimationClip.findByName(frogModel.animations, "Jump");
    if (!(mesh instanceof Mesh) || !idleClip || !jumpClip)
      throw new Error("Frog needs a mesh with Idle and Jump animations");
    mesh.material = material;
    mesh.frustumCulled = false;

    const { root } = this;
    root.name = "frog";
    root.scale.setScalar(size);
    root.visible = false;
    root.add(model);
    stage.mainScene.add(root);

    this.shadow = new Mesh(shadowGeometry);
    this.shadow.name = "frog-shadow";
    this.shadow.position.set(0, 0.1, 0);
    this.shadow.scale.set(0.22, 0.1, 0.26);
    this.shadow.visible = false;
    root.add(this.shadow);

    this.body = this.createBody();
    this.pose = physicsWorld.bindPose(this.body);
    this.mixer = new AnimationMixer(model);
    this.idle = this.mixer.clipAction(idleClip);
    this.jump = this.mixer.clipAction(jumpClip).setLoop(LoopOnce, 1);
    this.jump.clampWhenFinished = true;
  }

  get isHidden() {
    return this.state === "hidden";
  }

  get isSitting() {
    return this.state === "sitting";
  }

  get claimedSpotId() {
    return this.spotId;
  }

  appear(spotId: number) {
    const { root, body, idle, shadow } = this;
    const spot = this.frogSpots.positions[spotId];
    this.state = "sitting";
    this.spotId = spotId;
    root.position.copy(spot);
    root.rotation.y = Math.random() * Math.PI * 2;
    this.previousYaw = root.rotation.y;
    this.physicsYaw = root.rotation.y;
    root.visible = true;
    body.setTranslation(spot, true);
    body.setEnabled(true);
    this.pose.reset();
    idle.play();
    this.graphics.vsmPass.registerCaster(shadow, { type: "dynamic" });
  }

  leapTo(spotId: number) {
    const spot = this.frogSpots.positions[spotId];
    this.landing.copy(spot);
    this.startLeap(spotId);
  }

  escape(playerPosition: Vector3) {
    const { landing } = this;
    const { position } = this.root;
    landing.subVectors(position, playerPosition).setY(0).normalize();
    landing.multiplyScalar(this.maxLeap).add(position);
    const { x, z } = landing;
    const isOverWater = isWaterAt(this.assets, x, z);
    const diveHeight = this.surfaceHeight - DIVE_DEPTH;
    landing.y = isOverWater ? diveHeight : this.findGroundHeight(x, z);
    this.startLeap(null);
  }

  beforePhysics(delta: number) {
    const { state, spotId, root } = this;
    if (state === "hidden") return;
    this.previousYaw = this.physicsYaw;
    root.position.copy(this.pose.position);
    root.rotation.y = this.physicsYaw;
    this.mixer.update(delta);
    if (state === "leaping") this.updateLeap();
    else if (spotId !== null)
      root.position.copy(this.frogSpots.positions[spotId]);
    if (this.isHidden) return;
    this.physicsYaw = root.rotation.y;
    this.body.setNextKinematicTranslation(root.position);
  }

  update(alpha: number) {
    if (this.isHidden) return;
    this.pose.interpolate(alpha, this.root.position);
    this.root.rotation.y = MathUtils.lerp(
      this.previousYaw,
      this.physicsYaw,
      alpha,
    );
  }

  private createBody() {
    const { size } = this;
    const bodyDesc = RigidBodyDesc.kinematicPositionBased().setEnabled(false);
    const body = this.physicsWorld.addBody(bodyDesc);
    const collisionGroups = getCollisionGroups("frog");
    const colliderDesc = ColliderDesc.ball(COLLIDER_RADIUS * size)
      .setTranslation(0, COLLIDER_HEIGHT * size, 0)
      .setCollisionGroups(collisionGroups);
    this.physicsWorld.addCollider(colliderDesc, body);
    return body;
  }

  private startLeap(landingSpotId: number | null) {
    const { root, landing, idle, jump } = this;
    const { position } = root;
    this.kickTakeoffBody();
    this.takeoff.copy(position);
    this.takeoffYaw = root.rotation.y;
    const leapLength = Math.hypot(
      landing.x - position.x,
      landing.z - position.z,
    );
    this.arcHeight = leapLength * ARC_HEIGHT_PER_METER;
    this.spotId = landingSpotId;
    this.state = "leaping";
    idle.stop();
    jump.timeScale = motion.jumpSpeed;
    jump.reset().play();
  }

  private kickTakeoffBody() {
    const { position } = this.root;
    const { origin } = this.downwardRay;
    origin.x = position.x;
    origin.y = position.y + KICK_RAY_REACH;
    origin.z = position.z;
    const hit = this.physicsWorld.raycast(
      this.downwardRay,
      KICK_RAY_REACH * 2,
      { flags: QueryFilterFlags.ONLY_DYNAMIC },
    );
    const body = hit?.collider.parent();
    if (!body) return;
    const kickImpulse = KICK_SPEED * body.mass();
    this.kick.subVectors(position, this.landing).setY(0).normalize();
    this.kick.multiplyScalar(kickImpulse);
    body.applyImpulseAtPoint(this.kick, position, true);
  }

  private updateLeap() {
    const { root, jump, takeoff, landing, spotId, takeoffYaw, arcHeight } =
      this;
    if (spotId !== null) landing.copy(this.frogSpots.positions[spotId]);

    const { time } = jump;
    const heading = Math.atan2(landing.x - takeoff.x, landing.z - takeoff.z);
    const headingOffset = heading - takeoffYaw + Math.PI;
    const shortestTurn =
      MathUtils.euclideanModulo(headingOffset, Math.PI * 2) - Math.PI;
    const turnProgress = MathUtils.smoothstep(time, 0, JUMP_CLIP.takeoff);
    root.rotation.y = takeoffYaw + shortestTurn * turnProgress;

    const flightSeconds = JUMP_CLIP.landing - JUMP_CLIP.takeoff;
    const flightTime = (time - JUMP_CLIP.takeoff) / flightSeconds;
    const flightProgress = MathUtils.clamp(flightTime, 0, 1);
    const arc = 4 * flightProgress * (1 - flightProgress);
    root.position.lerpVectors(takeoff, landing, flightProgress);
    root.position.y += arcHeight * arc;

    const hasLanded = time >= JUMP_CLIP.landing;
    const isEscaping = spotId === null;
    if (hasLanded && isEscaping) {
      this.vanish();
      return;
    }
    const hasFinishedJump = time >= JUMP_CLIP.end;
    if (!hasFinishedJump) return;
    this.state = "sitting";
    jump.stop();
    this.idle.play();
  }

  dispose() {
    if (!this.isHidden) this.graphics.vsmPass.unregisterCaster(this.shadow);
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.mixer.getRoot());
    this.root.removeFromParent();
    this.physicsWorld.removeBody(this.body);
  }

  private vanish() {
    const { root, landing, jump, body, shadow } = this;
    const { x, z } = landing;
    const isDive = isWaterAt(this.assets, x, z);
    if (isDive) this.ripples.splash(landing);
    this.state = "hidden";
    root.visible = false;
    jump.stop();
    body.setEnabled(false);
    this.graphics.vsmPass.unregisterCaster(shadow);
  }

  private findGroundHeight(x: number, z: number) {
    const { origin } = this.downwardRay;
    origin.x = x;
    origin.y = GROUND_RAY_HEIGHT;
    origin.z = z;
    const hit = this.physicsWorld.raycast(
      this.downwardRay,
      GROUND_RAY_HEIGHT * 2,
      { flags: QueryFilterFlags.ONLY_FIXED },
    );
    if (!hit) throw new Error(`Frog escape found no ground at ${x}, ${z}`);
    return GROUND_RAY_HEIGHT - hit.timeOfImpact;
  }
}
