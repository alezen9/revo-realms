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
import { positionLocal, texture } from "three/tsl";
import { type State } from "../../Game";
import {
  assets,
  eventBus,
  frogSpots,
  graphics,
  physicsWorld,
  stage,
} from "../../systems";
import { getCollisionGroups } from "../../systems/physics/colliderTypes";
import { gameTime } from "../../systems/time/gameTime";
import type { WaterRipples } from "../water/WaterRipples";
import { config, motion, uniforms } from "./waterLiliesConfig";
import { debugWaterLilies } from "./waterLiliesDebug";
import {
  getLilyPosition,
  getPadUv,
  WaterLilyPadsMaterial,
} from "./WaterLilyPadsMaterial";
import { WaterLilyStemsMaterial } from "./WaterLilyStemsMaterial";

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
  position: Vector3;
  rotation: Quaternion;
  scale: Vector3;
  colliderRadius: number;
  frogSpotId: number;
  frogSpotOffset: Vector3;
};

export class WaterLilies {
  private lilies: Lily[] = [];
  private pads: InstancedMesh;
  private stems: InstancedMesh;
  private padHeight: number;
  private previousPlayerPosition = new Vector3();
  private playerVelocity = new Vector3();
  private awayFromPlayer = new Vector3();
  private pushPoint = new Vector3();
  private pushArm = new Vector3();
  private pushPointVelocity = new Vector3();
  private velocity = new Vector3();
  private spin = new Vector3();
  private impulse = new Vector3();
  private frogSpot = new Vector3();
  private lilyMatrix = new Matrix4();

  constructor(ripples: WaterRipples) {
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
      const frogSpotId = frogSpots.register(position);
      const frogSpotOffset = new Vector3(0, 0, FROG_SPOT_Z * size);
      const instanceId = this.lilies.length;
      this.lilies.push({
        instanceId,
        body,
        position,
        rotation,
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
    const padMaterial = new WaterLilyPadsMaterial(lilyPosition);
    const stemMaterial = new WaterLilyStemsMaterial(lilyPosition);
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    this.updateLilyMatrices();

    const padUv = getPadUv();
    const padOpacity = texture(assets.resources.waterLilyDiffuse, padUv).a;
    graphics.vsmPass.registerCaster(this.pads, {
      type: "dynamic",
      opacityNode: padOpacity,
      positionNode: lilyPosition,
    });
    graphics.vsmPass.registerCaster(this.stems, {
      type: "dynamic",
      positionNode: lilyPosition,
    });
    this.updateFrogSpots();

    eventBus.on("engine-render-update", this.onEngineUpdate);
    const bodies = this.lilies.map(({ body }) => body);
    debugWaterLilies([padMaterial, stemMaterial], bodies);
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
    const body = physicsWorld.world.createRigidBody(bodyDesc);
    const collisionGroups = getCollisionGroups("lily");
    const colliderDesc = ColliderDesc.cylinder(
      COLLIDER_HALF_THICKNESS,
      colliderRadius,
    )
      .setFriction(COLLIDER_FRICTION)
      .setCollisionGroups(collisionGroups);
    physicsWorld.world.createCollider(colliderDesc, body);
    return body;
  }

  private createLilyMesh(name: string, material: Material) {
    const { geometry } = assets.getMesh(name, assets.resources.waterLilyModel);
    const mesh = new InstancedMesh(geometry, material, this.lilies.length);
    mesh.name = name;
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);
    return mesh;
  }

  private onEngineUpdate = ({ player, delta }: State) => {
    if (delta === 0) return;
    const { position } = player;
    const { uPlayerPosition, uPlayerOnWater } = uniforms;
    const heightAbovePads = position.y - this.padHeight;
    const isPlayerOnWater = heightAbovePads < MAX_ON_WATER_HEIGHT;
    const targetOnWater = isPlayerOnWater ? 1 : 0;
    uPlayerPosition.value.copy(position);
    uPlayerOnWater.value = MathUtils.damp(
      uPlayerOnWater.value,
      targetOnWater,
      ON_WATER_RATE,
      delta,
    );
    this.playerVelocity.subVectors(position, this.previousPlayerPosition);
    this.playerVelocity.setY(0).divideScalar(delta);
    this.previousPlayerPosition.copy(position);

    this.pushLilies(position, delta);
    const hasMoved = this.readMovedLilies();
    if (hasMoved) this.updateLilyMatrices();
    this.updateFrogSpots();
  };

  private pushLilies(playerPosition: Vector3, delta: number) {
    const { uPlayerOnWater } = uniforms;
    for (const { body, position, colliderRadius } of this.lilies) {
      this.awayFromPlayer.subVectors(position, playerPosition).setY(0);
      const playerDistance = this.awayFromPlayer.length();
      const playerProximity = Math.max(0, 1 - playerDistance / PUSH_RADIUS);
      const playerInfluence = playerProximity * uPlayerOnWater.value;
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
      this.impulse.subVectors(this.playerVelocity, this.pushPointVelocity);
      this.impulse.setY(0).multiplyScalar(wakeRate);
      this.impulse.addScaledVector(this.awayFromPlayer, pushSpeed);
      const mass = body.mass();
      this.impulse.multiplyScalar(mass);
      body.applyImpulseAtPoint(this.impulse, this.pushPoint, true);
    }
  }

  private readMovedLilies() {
    let hasMoved = false;
    for (const { body, position, rotation } of this.lilies) {
      if (body.isSleeping()) continue;
      body.translation(position);
      body.rotation(rotation);
      hasMoved = true;

      body.linvel(this.velocity);
      body.angvel(this.spin);
      const isDrifting = this.velocity.lengthSq() > MIN_DRIFT_SPEED ** 2;
      const isSpinning = Math.abs(this.spin.y) > MIN_SPIN_SPEED;
      if (!isDrifting && !isSpinning) body.sleep();
    }
    return hasMoved;
  }

  private updateLilyMatrices() {
    for (const { instanceId, position, rotation, scale } of this.lilies) {
      this.lilyMatrix.compose(position, rotation, scale);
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
      frogSpots.updatePosition(frogSpotId, frogSpot);
    }
  }
}
