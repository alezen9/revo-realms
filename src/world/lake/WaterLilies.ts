import {
  ColliderDesc,
  type RigidBody,
  RigidBodyDesc,
} from "@dimforge/rapier3d";
import {
  Color,
  DoubleSide,
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Quaternion,
  Vector3,
} from "three";
import {
  float,
  Fn,
  hash,
  instanceIndex,
  normalMap,
  positionLocal,
  sin,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import type { FrogSpots } from "./FrogSpots";
import type { WaterRipples } from "./WaterRipples";
import { player } from "../player/Player";
import type { BodyPose } from "../../engine/physics/BodyPoses";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { uGameTimeInSeconds } from "../../engine/loop/gameTime";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { RevoStandardMaterial } from "../../engine/render/materials/RevoStandardMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { physics } from "../../engine/physics/Physics";
import { debugPanel } from "../../engine/debug/DebugPanel";

const PADS_PER_SIDE = 2;
const PAD_SEED = 101;
const FROG_SPOT_Z = -0.22;
const COLLIDER_RADIUS = 0.36;
const COLLIDER_HALF_THICKNESS = 0.02;
const COLLIDER_FRICTION = 0.3;
const SWELL_FREQUENCY = 0.9;
const SWELL_SPEED = 0.5;
const DIP_RADIUS = 1.6;
const ON_WATER_RATE = 4;
const MAX_ON_WATER_HEIGHT = 1.2;
const PUSH_RADIUS = 2.4;
const MIN_DRIFT_SPEED = 0.001;
const MIN_SPIN_SPEED = 0.001;

const motion = {
  pushStrength: 1.5,
  wakeDrag: 0.25,
  drag: 0.2,
  spinDrag: 0.5,
};

const uniforms = {
  uTint: uniform(new Color(0.51, 0.64, 0.55)),
  uDiffuseScale: uniform(6.4),
  uRoughnessScale: uniform(1),
  uNormalScale: uniform(0.8),
  uStemColor: uniform(new Color(0.12, 0.2, 0.08)),
  uSwell: uniform(0.02),
  uRippleLift: uniform(0.4),
  uDipDepth: uniform(0.5),
  uPlayerPosition: uniform(new Vector3()),
  uPlayerOnWater: uniform(0),
};

export class WaterLilies {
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

  private readonly frogSpots: FrogSpots;

  constructor(frogSpots: FrogSpots, ripples: WaterRipples) {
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
      const pose = physics.bindPose(body);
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
    const padMaterial = new WaterLilyPadsMaterial(lilyPosition);
    const stemMaterial = new WaterLilyStemsMaterial(lilyPosition);
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    this.updateLilyMatrices(1);
    stage.mainScene.add(this.pads);
    shadowCasters.add(this.pads, {
      positionNode: lilyPosition,
      getMaskUv: getPadUv,
    });
    surfaceHeight.add(this.pads);
    stage.mainScene.add(this.stems);
    shadowCasters.add(this.stems, {
      positionNode: lilyPosition,
    });
    this.updateFrogSpots();

    this.debug();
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
    const body = physics.addBody(bodyDesc);
    const collisionGroups = getCollisionGroups("lily");
    const colliderDesc = ColliderDesc.cylinder(
      COLLIDER_HALF_THICKNESS,
      colliderRadius,
    )
      .setFriction(COLLIDER_FRICTION)
      .setCollisionGroups(collisionGroups);
    physics.addCollider(colliderDesc, body);
    return body;
  }

  private createLilyMesh(name: string, material: Material) {
    const { geometry } = assets.getMesh(name, assets.resources.waterLilyModel);
    const mesh = new InstancedMesh(geometry, material, this.lilies.length);
    mesh.name = name;
    mesh.frustumCulled = false;
    return mesh;
  }

  beforePhysics(fixedDelta: number) {
    const heightAbovePads = player.physicsPosition.y - this.padHeight;
    const isPlayerOnWater = heightAbovePads < MAX_ON_WATER_HEIGHT;
    const targetOnWater = isPlayerOnWater ? 1 : 0;
    this.playerOnWater = MathUtils.damp(
      this.playerOnWater,
      targetOnWater,
      ON_WATER_RATE,
      fixedDelta,
    );
    this.pushLilies(fixedDelta);
  }

  afterPhysics() {
    const hasMoved = this.checkLilyMotion();
    this.hasMoved = hasMoved || this.hasMovedLastStep || this.hasMoved;
    this.hasMovedLastStep = hasMoved;
    this.updateFrogSpots();
  }

  update(alpha: number) {
    const { uPlayerPosition, uPlayerOnWater } = uniforms;
    uPlayerPosition.value.copy(player.position);
    uPlayerOnWater.value = this.playerOnWater;
    if (!this.hasMoved && !this.hasMovedLastStep) return;
    this.updateLilyMatrices(alpha);
    this.hasMoved = false;
  }

  private pushLilies(fixedDelta: number) {
    const { physicsPosition, physicsVelocity } = player;
    for (const { body, position, colliderRadius } of this.lilies) {
      this.awayFromPlayer.subVectors(position, physicsPosition).setY(0);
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

      const pushSpeed = playerInfluence * motion.pushStrength * fixedDelta;
      const wakeRate = playerInfluence * motion.wakeDrag * fixedDelta;
      this.impulse.subVectors(physicsVelocity, this.pushPointVelocity);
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
    const swellTime = uGameTimeInSeconds.value * SWELL_SPEED;
    for (const lily of this.lilies) {
      const { position, rotation, frogSpotId, frogSpotOffset } = lily;
      frogSpot.copy(frogSpotOffset).applyQuaternion(rotation).add(position);
      const swellAlongX = Math.sin(frogSpot.x * SWELL_FREQUENCY + swellTime);
      const swellAlongZ = Math.sin(frogSpot.z * SWELL_FREQUENCY - swellTime);
      frogSpot.y += (swellAlongX + swellAlongZ) * uniforms.uSwell.value;
      this.frogSpots.updatePosition(frogSpotId, frogSpot);
    }
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Water lilies",
      expanded: false,
    });
    folder.addBinding(uniforms.uTint, "value", {
      label: "Tint",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 10,
    });
    folder.addBinding(uniforms.uRoughnessScale, "value", {
      label: "Roughness scale",
      min: 0,
      max: 2,
      step: 0.01,
    });
    folder.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
      min: 0,
      max: 4,
      step: 0.01,
    });
    folder.addBinding(uniforms.uStemColor, "value", {
      label: "Stem color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uSwell, "value", {
      label: "Swell",
      min: 0,
      max: 0.1,
      step: 0.001,
    });
    folder.addBinding(uniforms.uRippleLift, "value", {
      label: "Ripple lift",
      min: 0,
      max: 10,
      step: 0.1,
    });
    folder.addBinding(uniforms.uDipDepth, "value", {
      label: "Dip depth",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(motion, "pushStrength", {
      label: "Push strength",
      min: 0,
      max: 3,
      step: 0.01,
    });
    folder.addBinding(motion, "wakeDrag", {
      label: "Wake drag",
      min: 0,
      max: 2,
      step: 0.01,
    });
    folder
      .addBinding(motion, "drag", {
        label: "Drag",
        min: 0.05,
        max: 5,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        for (const { body } of this.lilies) body.setLinearDamping(value);
      });
    folder
      .addBinding(motion, "spinDrag", {
        label: "Spin drag",
        min: 0.05,
        max: 5,
        step: 0.01,
      })
      .on("change", ({ value }) => {
        for (const { body } of this.lilies) body.setAngularDamping(value);
      });
  }
}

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

class WaterLilyPadsMaterial extends RevoStandardMaterial {
  constructor(lilyPosition: Node<"vec3">) {
    super();
    this.side = DoubleSide;
    this.metalness = 0;

    const { waterLilyDiffuse, waterLilyNormal } = assets.resources;
    const padUv = getPadUv(uv(), instanceIndex);
    const diffuse = texture(waterLilyDiffuse, padUv);
    const tinted = diffuse.rgb.mul(uniforms.uTint);
    this.colorNode = tinted.mul(uniforms.uDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.5;

    const normalSpecular = texture(waterLilyNormal, padUv);
    this.normalNode = normalMap(normalSpecular, uniforms.uNormalScale);
    const specular = normalSpecular.a;
    const roughness = float(1).sub(specular);
    this.roughnessNode = roughness.mul(uniforms.uRoughnessScale);

    this.positionNode = lilyPosition;
  }
}

class WaterLilyStemsMaterial extends RevoLambertMaterial {
  constructor(lilyPosition: Node<"vec3">) {
    super();
    this.side = DoubleSide;
    this.colorNode = uniforms.uStemColor;
    this.normalNode = transformNormalToView(vec3(0, 1, 0));
    this.positionNode = lilyPosition;
  }
}

const getPadUv = Fn<
  [baseUv: Node<"vec2">, instance: Node<"uint">],
  Node<"vec2">
>(([baseUv, instance]) => {
  const padCount = PADS_PER_SIDE * PADS_PER_SIDE;
  const seededInstance = instance.add(PAD_SEED);
  const padHash = hash(seededInstance);
  const padIndex = padHash.mul(padCount).floor();
  const padColumn = padIndex.mod(PADS_PER_SIDE);
  const padRow = padIndex.div(PADS_PER_SIDE).floor();
  const quadrantOffset = vec2(padColumn, padRow).div(PADS_PER_SIDE);
  return baseUv.add(quadrantOffset);
});

const getLilyPosition = Fn<
  [position: Node<"vec3">, rippleHeight: Node<"float">],
  Node<"vec3">
>(([position, rippleHeight]) => {
  const swellTime = uGameTimeInSeconds.mul(SWELL_SPEED);
  const swellPhaseX = position.x.mul(SWELL_FREQUENCY).add(swellTime);
  const swellPhaseZ = position.z.mul(SWELL_FREQUENCY).sub(swellTime);
  const swellAlongX = sin(swellPhaseX);
  const swellAlongZ = sin(swellPhaseZ);
  const swell = swellAlongX.add(swellAlongZ).mul(uniforms.uSwell);
  const playerDistance = position.xz.distance(uniforms.uPlayerPosition.xz);
  const playerProximity = smoothstep(DIP_RADIUS, 0, playerDistance);
  const playerInfluence = playerProximity.mul(uniforms.uPlayerOnWater);
  const freeFromPlayer = float(1).sub(playerInfluence);
  const rippleLift = rippleHeight.mul(uniforms.uRippleLift);
  const ripple = rippleLift.mul(freeFromPlayer);
  const dip = playerInfluence.mul(uniforms.uDipDepth);
  const heightOffset = swell.add(ripple).sub(dip);
  const surfaceOffset = vec3(0, heightOffset, 0);
  return position.add(surfaceOffset);
});
