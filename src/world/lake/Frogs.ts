import {
  ColliderDesc,
  QueryFilterFlags,
  Ray,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import {
  type AnimationAction,
  AnimationMixer,
  Color,
  DoubleSide,
  Group,
  LoopOnce,
  MathUtils,
  Mesh,
  Sphere,
  SphereGeometry,
  Vector3,
} from "three";
import { normalMap, texture, uniform, uv } from "three/tsl";
import { isWaterAt } from "./waterMask";
import { realmConfig } from "../realmConfig";
import { player } from "../player/Player";
import { FIXED_DELTA_IN_SECONDS, fixedStep } from "../../engine/time/FixedStep";
import type { BodyPose } from "../../engine/physics/BodyPose";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { physics } from "../../engine/physics/Physics";
import { debugPanel } from "../../engine/debug/DebugPanel";

const BIG_FROG = { size: 1.65, maxLeap: 2.5 };
const SMALL_FROG = { size: 1.25, maxLeap: 1.9 };
const JUMP_CLIP = { takeoff: 0.2, landing: 20 / 30, end: 0.8 };
const ALERT_RADIUS_IN_METERS = 4;
const ARC_HEIGHT_PER_METER = 0.25;
const DIVE_DEPTH_IN_METERS = 0.3;
const GROUND_RAY_HEIGHT_IN_METERS = 20;
const KICK_SPEED_IN_METERS_PER_SECOND = 0.08;
const KICK_RAY_REACH_IN_METERS = 0.5;
const COLLIDER_RADIUS_PER_SIZE = 0.15;
const COLLIDER_HEIGHT_PER_SIZE = 0.1;

const motion = {
  jumpSpeed: 2,
};

const uniforms = {
  uTint: uniform(new Color(0.51, 0.75, 0.45)),
  uDiffuseScale: uniform(0.8),
  uNormalScale: uniform(1),
};

const shadowGeometry = new SphereGeometry(1, 8, 6);

export class Frogs {
  private frogs: Frog[];
  private respawnBounds = new Sphere();

  private readonly frogSpots: Vector3[];

  constructor(frogSpots: Vector3[]) {
    this.frogSpots = frogSpots;

    const frogMesh = assets.getMesh("Frog", assets.resources.frogModel);
    frogMesh.material = new FrogMaterial();
    frogMesh.frustumCulled = false;
    this.frogs = [new Frog(BIG_FROG), new Frog(SMALL_FROG)];

    this.debug();
  }

  beforePhysics() {
    for (const frog of this.frogs) {
      frog.beforePhysics();
      if (frog.isHidden) this.respawn(frog);
      else if (frog.isSitting) this.reactToPlayer(frog);
    }
  }

  update() {
    for (const frog of this.frogs) frog.update();
  }

  private reactToPlayer(frog: Frog) {
    const { position } = frog.root;
    const playerDistanceSquared = horizontalDistanceSquared(
      position,
      player.physicsPosition,
    );
    const isStartled = playerDistanceSquared < ALERT_RADIUS_IN_METERS ** 2;
    if (!isStartled) return;

    const safeSpot = this.findSafeSpot(frog);
    if (!safeSpot) {
      frog.escape();
      return;
    }
    frog.leapTo(safeSpot);
  }

  private findSafeSpot(frog: Frog) {
    const { position } = frog.root;
    let safestSpot: Vector3 | null = null;
    let safestPlayerDistanceSquared = ALERT_RADIUS_IN_METERS ** 2;
    for (const spot of this.frogSpots) {
      const leapSquared = horizontalDistanceSquared(position, spot);
      const isReachable = leapSquared < frog.maxLeap ** 2;
      if (!isReachable || this.isSpotTaken(spot)) continue;

      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        player.physicsPosition,
      );
      const isSafer = playerDistanceSquared > safestPlayerDistanceSquared;
      if (!isSafer) continue;
      safestSpot = spot;
      safestPlayerDistanceSquared = playerDistanceSquared;
    }
    return safestSpot;
  }

  private respawn(frog: Frog) {
    this.respawnBounds.radius = frog.size;

    const hiddenSpots: Vector3[] = [];
    for (const spot of this.frogSpots) {
      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        player.physicsPosition,
      );
      const isOutsideAlert =
        playerDistanceSquared > ALERT_RADIUS_IN_METERS ** 2;
      if (!isOutsideAlert || this.isSpotTaken(spot)) continue;
      this.respawnBounds.center.copy(spot);
      const isInView = stage.isInMainCameraFrustum(this.respawnBounds);
      if (!isInView) hiddenSpots.push(spot);
    }
    if (hiddenSpots.length === 0) return;
    const pick = MathUtils.randInt(0, hiddenSpots.length - 1);
    frog.appear(hiddenSpots[pick]);
  }

  private isSpotTaken(spot: Vector3) {
    return this.frogs.some((frog) => frog.spot === spot);
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Frogs",
      expanded: false,
    });
    const tintTarget = srgbColorTarget(uniforms.uTint.value);
    folder.addBinding(tintTarget, "value", {
      label: "Tint",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 5,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
      max: 4,
      step: 0.01,
    });
    folder.addBinding(motion, "jumpSpeed", {
      label: "Jump speed",
      min: 0.5,
      max: 3,
      step: 0.01,
    });
    const scale = { value: 1 };
    folder
      .addBinding(scale, "value", {
        label: "Scale",
        min: 0.5,
        max: 2,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        for (const { root, size } of this.frogs)
          root.scale.setScalar(size * value);
      });
  }
}

type FrogTraits = typeof BIG_FROG;

type FrogState = "hidden" | "sitting" | "leaping";

class Frog {
  readonly root = new Group();
  readonly size: number;
  readonly maxLeap: number;
  spot: Vector3 | null = null;
  private state: FrogState = "hidden";
  private readonly pose: BodyPose;
  private previousYaw = 0;
  private physicsYaw = 0;
  private takeoff = new Vector3();
  private landing = new Vector3();
  private takeoffYaw = 0;
  private arcHeight = 0;
  private body: RigidBody;
  private mixer: AnimationMixer;
  private idle: AnimationAction;
  private jump: AnimationAction;
  private kick = new Vector3();
  private downwardRay = new Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  constructor(traits: FrogTraits) {
    const { size, maxLeap } = traits;
    this.size = size;
    this.maxLeap = maxLeap;

    const { frogModel } = assets.resources;
    const model = frogModel.scene.clone();

    const { root } = this;
    root.name = "frog";
    root.scale.setScalar(0);
    root.add(model);
    stage.mainScene.add(root);

    const shadow = new Mesh(shadowGeometry);
    shadow.name = "frog-shadow";
    shadow.position.set(0, 0.1, 0);
    shadow.scale.set(0.22, 0.1, 0.26);
    shadow.visible = false;
    root.add(shadow);
    shadowCasters.add(shadow);

    this.body = this.createBody();
    this.pose = physics.bindPose(this.body);
    this.mixer = new AnimationMixer(model);
    this.idle = this.mixer.clipAction(assets.getClip("Idle", frogModel));
    this.jump = this.mixer
      .clipAction(assets.getClip("Jump", frogModel))
      .setLoop(LoopOnce, 1);
    this.jump.clampWhenFinished = true;
  }

  get isHidden() {
    return this.state === "hidden";
  }

  get isSitting() {
    return this.state === "sitting";
  }

  appear(spot: Vector3) {
    const { root, body, idle } = this;
    this.state = "sitting";
    this.spot = spot;
    root.position.copy(spot);
    root.rotation.y = Math.random() * Math.PI * 2;
    this.previousYaw = root.rotation.y;
    this.physicsYaw = root.rotation.y;
    root.scale.setScalar(this.size);
    body.setTranslation(spot, true);
    body.setEnabled(true);
    this.pose.reset();
    idle.play();
  }

  leapTo(spot: Vector3) {
    this.landing.copy(spot);
    this.startLeap(spot);
  }

  escape() {
    const { landing } = this;
    const { position } = this.root;
    landing.subVectors(position, player.physicsPosition).setY(0).normalize();
    landing.multiplyScalar(this.maxLeap).add(position);
    const { x, z } = landing;
    const isOverWater = isWaterAt(x, z);
    const diveHeight =
      realmConfig.WATER_SURFACE_Y_IN_METERS - DIVE_DEPTH_IN_METERS;
    const landingHeight = isOverWater
      ? diveHeight
      : this.findGroundHeight(x, z);
    if (landingHeight === null) return;
    landing.y = landingHeight;
    this.startLeap(null);
  }

  beforePhysics() {
    const { state, spot, root } = this;
    if (state === "hidden") return;
    this.previousYaw = this.physicsYaw;
    root.position.copy(this.pose.position);
    root.rotation.y = this.physicsYaw;
    this.mixer.update(FIXED_DELTA_IN_SECONDS);
    if (state === "leaping") this.updateLeap();
    else if (spot) root.position.copy(spot);
    if (this.isHidden) return;
    this.physicsYaw = root.rotation.y;
    this.body.setNextKinematicTranslation(root.position);
  }

  update() {
    if (this.isHidden) return;
    this.pose.interpolate(this.root.position);
    this.root.rotation.y = MathUtils.lerp(
      this.previousYaw,
      this.physicsYaw,
      fixedStep.progressToNextStep,
    );
  }

  private createBody() {
    const { size } = this;
    const bodyDesc = RigidBodyDesc.kinematicPositionBased().setEnabled(false);
    const body = physics.addBody(bodyDesc);
    const collisionGroups = getCollisionGroups("frog");
    const colliderDesc = ColliderDesc.ball(COLLIDER_RADIUS_PER_SIZE * size)
      .setTranslation(0, COLLIDER_HEIGHT_PER_SIZE * size, 0)
      .setCollisionGroups(collisionGroups);
    physics.addCollider(colliderDesc, body);
    return body;
  }

  private startLeap(landingSpot: Vector3 | null) {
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
    this.spot = landingSpot;
    this.state = "leaping";
    idle.stop();
    jump.timeScale = motion.jumpSpeed;
    jump.reset().play();
  }

  private kickTakeoffBody() {
    const { position } = this.root;
    const { origin } = this.downwardRay;
    origin.x = position.x;
    origin.y = position.y + KICK_RAY_REACH_IN_METERS;
    origin.z = position.z;
    const hit = physics.raycast(
      this.downwardRay,
      KICK_RAY_REACH_IN_METERS * 2,
      {
        flags: QueryFilterFlags.ONLY_DYNAMIC,
      },
    );
    const body = hit?.collider.parent();
    if (!body) return;
    const kickImpulse = KICK_SPEED_IN_METERS_PER_SECOND * body.mass();
    this.kick.subVectors(position, this.landing).setY(0).normalize();
    this.kick.multiplyScalar(kickImpulse);
    body.applyImpulseAtPoint(this.kick, position, true);
  }

  private updateLeap() {
    const { root, jump, takeoff, landing, spot, takeoffYaw, arcHeight } = this;
    if (spot) landing.copy(spot);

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
    const isEscaping = !spot;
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

  private vanish() {
    this.state = "hidden";
    this.root.scale.setScalar(0);
    this.jump.stop();
    this.body.setEnabled(false);
  }

  private findGroundHeight(x: number, z: number) {
    const { origin } = this.downwardRay;
    origin.x = x;
    origin.y = GROUND_RAY_HEIGHT_IN_METERS;
    origin.z = z;
    const hit = physics.raycast(
      this.downwardRay,
      GROUND_RAY_HEIGHT_IN_METERS * 2,
      {
        flags: QueryFilterFlags.ONLY_FIXED,
        groups: getCollisionGroups("frog"),
      },
    );
    if (!hit) return null;
    return GROUND_RAY_HEIGHT_IN_METERS - hit.timeOfImpact;
  }
}

class FrogMaterial extends RevoStandardMaterial {
  constructor() {
    super();
    const { frogDiffuse, frogNormal } = assets.resources;
    const frogUv = uv();
    const diffuse = texture(frogDiffuse, frogUv).rgb;
    const normal = texture(frogNormal, frogUv);
    const tinted = diffuse.mul(uniforms.uTint);
    this.colorNode = tinted.mul(uniforms.uDiffuseScale);
    this.normalNode = normalMap(normal, uniforms.uNormalScale);
    this.roughness = 0.65;
    this.metalness = 0;
    this.side = DoubleSide;
  }
}

const horizontalDistanceSquared = (from: Vector3, to: Vector3) =>
  (from.x - to.x) ** 2 + (from.z - to.z) ** 2;
