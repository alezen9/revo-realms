import type { Stage } from "../../engine/render/Stage";
import type { Assets } from "../../engine/assets/Assets";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import type { BodyPose } from "../../engine/physics/BodyPoses";
import type { Physics } from "../../engine/physics/Physics";
import type { FrogSpots } from "../FrogSpots";
import {
  ColliderDesc,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import {
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3,
} from "three";
import { positionLocal } from "three/tsl";

import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { gameTime } from "../../engine/loop/gameTime";
import type { WaterRipples } from "../water/WaterRipples";
import { config, motion, uniforms } from "./waterLiliesConfig";
import { debugWaterLilies } from "./waterLiliesDebug";
import {
  getLilyPosition,
  WaterLilyPadsMaterial,
} from "./WaterLilyPadsMaterial";
import { WaterLilyStemsMaterial } from "./WaterLilyStemsMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { vsmCasters } from "../../engine/render/shadows/casters/VSMCasters";

const {
  FROG_SPOT_Z,
  COLLIDER_RADIUS,
  COLLIDER_HALF_THICKNESS,
  COLLIDER_FRICTION,
  SWELL_FREQUENCY,
  SWELL_SPEED,
  ON_WATER_RATE,
  MAX_ON_WATER_HEIGHT,
  PUSH_RADIUS,
  MIN_DRIFT_SPEED,
  MIN_SPIN_SPEED,
} = config;

type Lily = {
  instanceId: number;
  body: RigidBody;
  pose: BodyPose;
  position: Vector3;
  rotation: Quaternion;
  scale: Vector3;
  colliderRadius: number;
  frogSpotId: number;
  frogSpotOffset: Vector3;
};

type WaterLiliesDependencies = {
  assets: Assets;
  stage: Stage;
  debugPanel: DebugPanel;
  physicsWorld: Physics;
  frogSpots: FrogSpots;
};

export class WaterLilies {
  private readonly disposers: VoidFunction[] = [];

  private lilies: Lily[] = [];
  private pads: InstancedMesh;
  private stems: InstancedMesh;
  private padHeight: number;
  private playerOnWater = 0;
  private hasMoved = false;
  private awayFromPlayer = new Vector3();
  private pushPoint = new Vector3();
  private pushArm = new Vector3();
  private pushPointVelocity = new Vector3();
  private velocity = new Vector3();
  private spin = new Vector3();
  private impulse = new Vector3();
  private frogSpot = new Vector3();
  private lilyMatrix = new Matrix4();
  private renderPosition = new Vector3();
  private renderRotation = new Quaternion();
  private hasMovedLastStep = false;

  private readonly assets: Assets;
  private readonly physicsWorld: Physics;
  private readonly frogSpots: FrogSpots;

  constructor(
    {
      assets,
      stage,
      debugPanel,
      physicsWorld,
      frogSpots,
    }: WaterLiliesDependencies,
    ripples: WaterRipples,
  ) {
    this.assets = assets;
    this.physicsWorld = physicsWorld;
    this.frogSpots = frogSpots;

    const markers = assets.getObject(
      "water-lilies",
      assets.resources.terrainModel,
    );
    markers.updateWorldMatrix(true, true);
    for (const marker of markers.children) {
      const position = new Vector3();
      const rotation = new Quaternion();
      const scale = new Vector3();
      marker.matrixWorld.decompose(position, rotation, scale);
      const { x: size } = scale;
      const colliderRadius = size * COLLIDER_RADIUS;
      const body = this.createLilyBody(position, rotation, colliderRadius);
      this.disposers.push(physicsWorld.removeBody.bind(physicsWorld, body));
      const pose = physicsWorld.bindPose(body);
      const frogSpotId = frogSpots.register(position);
      const frogSpotOffset = new Vector3(0, 0, FROG_SPOT_Z * size);
      const instanceId = this.lilies.length;
      this.lilies.push({
        instanceId,
        body,
        pose,
        position: pose.position,
        rotation: pose.rotation,
        scale,
        colliderRadius,
        frogSpotId,
        frogSpotOffset,
      });
    }
    const [firstLily] = this.lilies;
    this.padHeight = firstLily.position.y;

    const rippleHeight = ripples.sampleHeight(positionLocal.xz);
    const lilyPosition = getLilyPosition(positionLocal, rippleHeight);
    const padMaterial = new WaterLilyPadsMaterial(
      atmosphere,
      assets.resources.waterLilyDiffuse,
      assets.resources.waterLilyNormal,
      lilyPosition,
    );
    const stemMaterial = new WaterLilyStemsMaterial(atmosphere, lilyPosition);
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    this.updateLilyMatrices(1);

    this.disposers.push(this.pads.dispose.bind(this.pads));
    this.disposers.push(this.stems.dispose.bind(this.stems));
    this.disposers.push(padMaterial.dispose.bind(padMaterial));
    stage.mainScene.add(this.pads);
    this.disposers.push(this.pads.removeFromParent.bind(this.pads));
    this.disposers.push(
      vsmCasters.registerMesh(this.pads, {
        id: "lily-pad",
        castsShadow: true,
        type: "dynamic",
        opacityNode: padMaterial.shadowOpacity,
        positionNode: lilyPosition,
      }),
    );
    this.disposers.push(stemMaterial.dispose.bind(stemMaterial));
    stage.mainScene.add(this.stems);
    this.disposers.push(this.stems.removeFromParent.bind(this.stems));
    this.disposers.push(
      vsmCasters.registerMesh(this.stems, {
        id: "lily-stem",
        castsShadow: true,
        type: "dynamic",
        positionNode: lilyPosition,
      }),
    );
    this.updateFrogSpots();

    const bodies = this.lilies.map(({ body }) => body);
    const folder = debugWaterLilies(debugPanel, bodies);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }

  private createLilyBody(
    position: Vector3,
    rotation: Quaternion,
    colliderRadius: number,
  ) {
    const { x, y, z } = position;
    // rapier's own sleep freezes pads still drifting at about 9 cm/s
    const bodyDesc = RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setRotation(rotation)
      .enabledTranslations(true, false, true)
      .enabledRotations(false, true, false)
      .setLinearDamping(motion.drag)
      .setAngularDamping(motion.spinDrag)
      .setCanSleep(false)
      .setSleeping(true);
    const body = this.physicsWorld.addBody(bodyDesc);
    const collisionGroups = getCollisionGroups("lily");
    const colliderDesc = ColliderDesc.cylinder(
      COLLIDER_HALF_THICKNESS,
      colliderRadius,
    )
      .setFriction(COLLIDER_FRICTION)
      .setCollisionGroups(collisionGroups);
    this.physicsWorld.addCollider(colliderDesc, body);
    return body;
  }

  private createLilyMesh(name: string, material: Material) {
    const { geometry } = this.assets.getMesh(
      name,
      this.assets.resources.waterLilyModel,
    );
    const mesh = new InstancedMesh(geometry, material, this.lilies.length);
    mesh.name = name;
    mesh.frustumCulled = false;
    return mesh;
  }

  beforePhysics(
    delta: number,
    playerPosition: Vector3,
    playerVelocity: Vector3,
  ) {
    const heightAbovePads = playerPosition.y - this.padHeight;
    const isPlayerOnWater = heightAbovePads < MAX_ON_WATER_HEIGHT;
    const targetOnWater = isPlayerOnWater ? 1 : 0;
    this.playerOnWater = MathUtils.damp(
      this.playerOnWater,
      targetOnWater,
      ON_WATER_RATE,
      delta,
    );
    this.pushLilies(playerPosition, playerVelocity, delta);
  }

  afterPhysics() {
    const hasMoved = this.checkLilyMotion();
    this.hasMoved = hasMoved || this.hasMovedLastStep || this.hasMoved;
    this.hasMovedLastStep = hasMoved;
    this.updateFrogSpots();
  }

  update(playerPosition: Vector3, alpha: number) {
    const { uPlayerPosition, uPlayerOnWater } = uniforms;
    uPlayerPosition.value.copy(playerPosition);
    uPlayerOnWater.value = this.playerOnWater;
    if (!this.hasMoved && !this.hasMovedLastStep) return;
    this.updateLilyMatrices(alpha);
    this.hasMoved = false;
  }

  private pushLilies(
    playerPosition: Vector3,
    playerVelocity: Vector3,
    delta: number,
  ) {
    for (const { body, position, colliderRadius } of this.lilies) {
      this.awayFromPlayer.subVectors(position, playerPosition).setY(0);
      const playerDistance = this.awayFromPlayer.length();
      const playerProximity = Math.max(0, 1 - playerDistance / PUSH_RADIUS);
      const playerInfluence = playerProximity * this.playerOnWater;
      if (playerInfluence === 0) continue;

      this.awayFromPlayer.normalize();
      const nearestReach = Math.min(playerDistance, colliderRadius);
      this.pushPoint.copy(position);
      this.pushPoint.addScaledVector(this.awayFromPlayer, -nearestReach);
      this.pushArm.subVectors(this.pushPoint, position);
      body.linvel(this.velocity);
      body.angvel(this.spin);
      this.pushPointVelocity.crossVectors(this.spin, this.pushArm);
      this.pushPointVelocity.add(this.velocity);

      const pushSpeed = playerInfluence * motion.pushStrength * delta;
      const wakeRate = playerInfluence * motion.wakeDrag * delta;
      this.impulse.subVectors(playerVelocity, this.pushPointVelocity);
      this.impulse.setY(0).multiplyScalar(wakeRate);
      this.impulse.addScaledVector(this.awayFromPlayer, pushSpeed);
      const mass = body.mass();
      this.impulse.multiplyScalar(mass);
      body.applyImpulseAtPoint(this.impulse, this.pushPoint, true);
    }
  }

  private checkLilyMotion() {
    let hasMoved = false;
    for (const { body } of this.lilies) {
      if (body.isSleeping()) continue;
      hasMoved = true;

      body.linvel(this.velocity);
      body.angvel(this.spin);
      const isDrifting = this.velocity.lengthSq() > MIN_DRIFT_SPEED ** 2;
      const isSpinning = Math.abs(this.spin.y) > MIN_SPIN_SPEED;
      if (!isDrifting && !isSpinning) body.sleep();
    }
    return hasMoved;
  }

  private updateLilyMatrices(alpha: number) {
    const { renderPosition, renderRotation } = this;
    for (const { instanceId, pose, scale } of this.lilies) {
      pose.interpolate(alpha, renderPosition, renderRotation);
      this.lilyMatrix.compose(renderPosition, renderRotation, scale);
      this.pads.setMatrixAt(instanceId, this.lilyMatrix);
      this.stems.setMatrixAt(instanceId, this.lilyMatrix);
    }
    this.pads.instanceMatrix.needsUpdate = true;
    this.stems.instanceMatrix.needsUpdate = true;
  }

  private updateFrogSpots() {
    const { frogSpot } = this;
    const swellTime = gameTime.value * SWELL_SPEED;
    for (const lily of this.lilies) {
      const { position, rotation, frogSpotId, frogSpotOffset } = lily;
      frogSpot.copy(frogSpotOffset).applyQuaternion(rotation).add(position);
      const swellAlongX = Math.sin(frogSpot.x * SWELL_FREQUENCY + swellTime);
      const swellAlongZ = Math.sin(frogSpot.z * SWELL_FREQUENCY - swellTime);
      frogSpot.y += (swellAlongX + swellAlongZ) * uniforms.uSwell.value;
      this.frogSpots.updatePosition(frogSpotId, frogSpot);
    }
  }
}
