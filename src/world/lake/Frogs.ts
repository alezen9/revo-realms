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
import type { FrogSpots } from "./FrogSpots";
import type { Water } from "./Water";
import { ripples } from "../Ripples";
import { realmConfig } from "../realmConfig";
import { player } from "../player/Player";
import type { BodyPose } from "../../engine/physics/BodyPoses";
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
const ALERT_RADIUS = 4;
const ARC_HEIGHT_PER_METER = 0.25;
const DIVE_DEPTH = 0.3;
const GROUND_RAY_HEIGHT = 20;
const KICK_SPEED = 0.08;
const KICK_RAY_REACH = 0.5;
const COLLIDER_RADIUS = 0.15;
const COLLIDER_HEIGHT = 0.1;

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

  private readonly frogSpots: FrogSpots;

  constructor(frogSpots: FrogSpots, water: Water) {
    this.frogSpots = frogSpots;

    const frogMesh = assets.getMesh("Frog", assets.resources.frogModel);
    frogMesh.material = new FrogMaterial();
    frogMesh.frustumCulled = false;
    const bigFrog = new Frog(frogSpots, BIG_FROG, water);
    const smallFrog = new Frog(frogSpots, SMALL_FROG, water);
    this.frogs = [bigFrog, smallFrog];

    this.debug();
  }

  beforePhysics(fixedDelta: number) {
    for (const frog of this.frogs) {
      frog.beforePhysics(fixedDelta);
      if (frog.isHidden) this.respawn(frog);
      else if (frog.isSitting) this.reactToPlayer(frog);
    }
  }

  update(alpha: number) {
    for (const frog of this.frogs) frog.update(alpha);
  }

  private reactToPlayer(frog: Frog) {
    const { position } = frog.root;
    const playerDistanceSquared = horizontalDistanceSquared(
      position,
      player.physicsPosition,
    );
    const isStartled = playerDistanceSquared < ALERT_RADIUS ** 2;
    if (!isStartled) return;

    const safeSpotId = this.findSafeSpot(frog);
    if (safeSpotId === null) {
      frog.escape();
      return;
    }
    frog.leapTo(safeSpotId);
  }

  private findSafeSpot(frog: Frog) {
    const { position } = frog.root;
    const { positions } = this.frogSpots;
    let safestSpotId: number | null = null;
    let safestPlayerDistanceSquared = ALERT_RADIUS ** 2;
    for (let spotId = 0; spotId < positions.length; spotId++) {
      const spot = positions[spotId];
      const leapSquared = horizontalDistanceSquared(position, spot);
      const isReachable = leapSquared < frog.maxLeap ** 2;
      if (!isReachable || this.isSpotTaken(spotId)) continue;

      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        player.physicsPosition,
      );
      const isSafer = playerDistanceSquared > safestPlayerDistanceSquared;
      if (!isSafer) continue;
      safestSpotId = spotId;
      safestPlayerDistanceSquared = playerDistanceSquared;
    }
    return safestSpotId;
  }

  private respawn(frog: Frog) {
    this.respawnBounds.radius = frog.size;

    const { positions } = this.frogSpots;
    let respawnSpotId: number | null = null;
    let hiddenSpotCount = 0;
    for (let spotId = 0; spotId < positions.length; spotId++) {
      const spot = positions[spotId];
      const playerDistanceSquared = horizontalDistanceSquared(
        spot,
        player.physicsPosition,
      );
      const isOutsideAlert = playerDistanceSquared > ALERT_RADIUS ** 2;
      if (!isOutsideAlert || this.isSpotTaken(spotId)) continue;
      this.respawnBounds.center.copy(spot);
      const isInView = stage.isInMainCameraFrustum(this.respawnBounds);
      if (isInView) continue;

      hiddenSpotCount++;
      const pick = Math.random() * hiddenSpotCount;
      const isPicked = pick < 1;
      if (isPicked) respawnSpotId = spotId;
    }
    if (respawnSpotId === null) return;
    frog.appear(respawnSpotId);
  }

  private isSpotTaken(spotId: number) {
    return this.frogs.some((frog) => frog.claimedSpotId === spotId);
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
  private state: FrogState = "hidden";
  private spotId: number | null = null;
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
  private surfaceHeight: number;
  private kick = new Vector3();
  private downwardRay = new Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: -1, z: 0 });

  private readonly frogSpots: FrogSpots;

  constructor(frogSpots: FrogSpots, traits: FrogTraits, water: Water) {
    this.frogSpots = frogSpots;

    const { size, maxLeap } = traits;
    this.size = size;
    this.maxLeap = maxLeap;
    this.surfaceHeight = water.surfaceHeight;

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

  get claimedSpotId() {
    return this.spotId;
  }

  appear(spotId: number) {
    const { root, body, idle } = this;
    const spot = this.frogSpots.positions[spotId];
    this.state = "sitting";
    this.spotId = spotId;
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

  leapTo(spotId: number) {
    const spot = this.frogSpots.positions[spotId];
    this.landing.copy(spot);
    this.startLeap(spotId);
  }

  escape() {
    const { landing } = this;
    const { position } = this.root;
    landing.subVectors(position, player.physicsPosition).setY(0).normalize();
    landing.multiplyScalar(this.maxLeap).add(position);
    const { x, z } = landing;
    const isOverWater = isWaterAt(x, z);
    const diveHeight = this.surfaceHeight - DIVE_DEPTH;
    const landingHeight = isOverWater
      ? diveHeight
      : this.findGroundHeight(x, z);
    if (landingHeight === null) return;
    landing.y = landingHeight;
    this.startLeap(null);
  }

  beforePhysics(fixedDelta: number) {
    const { state, spotId, root } = this;
    if (state === "hidden") return;
    this.previousYaw = this.physicsYaw;
    root.position.copy(this.pose.position);
    root.rotation.y = this.physicsYaw;
    this.mixer.update(fixedDelta);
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
    const body = physics.addBody(bodyDesc);
    const collisionGroups = getCollisionGroups("frog");
    const colliderDesc = ColliderDesc.ball(COLLIDER_RADIUS * size)
      .setTranslation(0, COLLIDER_HEIGHT * size, 0)
      .setCollisionGroups(collisionGroups);
    physics.addCollider(colliderDesc, body);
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
    const hit = physics.raycast(this.downwardRay, KICK_RAY_REACH * 2, {
      flags: QueryFilterFlags.ONLY_DYNAMIC,
    });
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

  private vanish() {
    const { root, landing, jump, body } = this;
    const { x, z } = landing;
    const isDive = isWaterAt(x, z);
    if (isDive) ripples.splash(landing);
    this.state = "hidden";
    root.scale.setScalar(0);
    jump.stop();
    body.setEnabled(false);
  }

  private findGroundHeight(x: number, z: number) {
    const { origin } = this.downwardRay;
    origin.x = x;
    origin.y = GROUND_RAY_HEIGHT;
    origin.z = z;
    const hit = physics.raycast(this.downwardRay, GROUND_RAY_HEIGHT * 2, {
      flags: QueryFilterFlags.ONLY_FIXED,
      groups: getCollisionGroups("frog"),
    });
    if (!hit) return null;
    return GROUND_RAY_HEIGHT - hit.timeOfImpact;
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

const isWaterAt = (x: number, z: number) => {
  const { HALF_MAP_SIZE, MAP_SIZE } = realmConfig;
  const { waterMaskResolution, waterMask } = assets.resources;
  const column = Math.floor(
    ((x + HALF_MAP_SIZE) / MAP_SIZE) * waterMaskResolution,
  );
  const row = Math.floor(
    ((z + HALF_MAP_SIZE) / MAP_SIZE) * waterMaskResolution,
  );
  const index = row * waterMaskResolution + column;
  return (waterMask[index >> 3] & (1 << (index & 7))) !== 0;
};
