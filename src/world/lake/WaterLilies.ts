import {
  ColliderDesc,
  QueryFilterFlags,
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
  mix,
  normalMap,
  positionLocal,
  sin,
  smoothstep,
  texture,
  transformNormalToView,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { ripples } from "../Ripples";
import { FIXED_DELTA_IN_SECONDS } from "../../engine/time/FixedStep";
import type { BodyPose } from "../../engine/physics/BodyPose";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import {
  uGameDeltaTimeInSeconds,
  uGameTimeInSeconds,
} from "../../engine/time/gameTime";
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
const FROG_SPOT_Z_PER_SIZE = -0.22;
const COLLIDER_RADIUS_PER_SIZE = 0.36;
const COLLIDER_HALF_THICKNESS_IN_METERS = 0.02;
const COLLIDER_FRICTION = 0.3;
const SWELL_FREQUENCY_IN_RADIANS_PER_METER = 0.9;
const SWELL_SPEED_IN_RADIANS_PER_SECOND = 0.5;
const DIP_REACH_IN_METERS = 1.1;
const DIP_FOLLOW_REACH_IN_METERS = 2.5;
const DIP_FOLLOW_RATE_PER_SECOND = 25;
const PUSH_REACH_IN_METERS = 1.9;
const THINGS_THAT_PUSH = {
  flags: QueryFilterFlags.EXCLUDE_FIXED,
  groups: getCollisionGroups("water"),
};
const MIN_DRIFT_SPEED_IN_METERS_PER_SECOND = 0.001;
const MIN_SPIN_SPEED_IN_RADIANS_PER_SECOND = 0.001;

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
  uRippleLift: uniform(0.3),
  uDipDepth: uniform(0.5),
};

export class WaterLilies {
  private lilies: Lily[] = [];
  private pads: InstancedMesh;
  private stems: InstancedMesh;
  private hasMoved = false;
  private awayFromThing = new Vector3();
  private pushPoint = new Vector3();
  private pushPointVelocity = new Vector3();
  private thingVelocity = new Vector3();
  private velocity = new Vector3();
  private spin = new Vector3();
  private impulse = new Vector3();
  private lilyMatrix = new Matrix4();
  private renderPosition = new Vector3();
  private renderRotation = new Quaternion();
  private hasMovedLastStep = false;

  constructor(frogSpots: Vector3[]) {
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
      const colliderRadius = size * COLLIDER_RADIUS_PER_SIZE;
      const body = this.createLilyBody(position, rotation, colliderRadius);
      const pose = physics.bindPose(body);
      const frogSpot = new Vector3();
      frogSpots.push(frogSpot);
      const frogSpotOffset = new Vector3(0, 0, FROG_SPOT_Z_PER_SIZE * size);
      const instanceId = this.lilies.length;
      this.lilies.push({
        instanceId,
        body,
        pose,
        position: pose.position,
        rotation: pose.rotation,
        scale,
        colliderRadius,
        nearestThingPoint: new Vector3(),
        dipCenter: new Vector3(),
        frogSpot,
        frogSpotOffset,
      });
    }

    // x -> worldX
    // y -> worldY
    // z -> worldZ
    const dipCenters = this.lilies.map(({ dipCenter }) => dipCenter);
    const uDipCenters = uniformArray<"vec3">(dipCenters, "vec3");
    const dipCenter = uDipCenters.element(instanceIndex);
    const rippleHeight = ripples.sampleHeight(positionLocal.xz);
    const lilyPosition = getLilyPosition(
      positionLocal,
      rippleHeight,
      dipCenter,
    );
    const padMaterial = new WaterLilyPadsMaterial(lilyPosition);
    const stemMaterial = new WaterLilyStemsMaterial(lilyPosition);
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    this.updateLilyMatrices();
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
      COLLIDER_HALF_THICKNESS_IN_METERS,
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

  beforePhysics() {
    for (const lily of this.lilies) this.pushLily(lily);
  }

  afterPhysics() {
    const hasMoved = this.checkLilyMotion();
    this.hasMoved = hasMoved || this.hasMovedLastStep || this.hasMoved;
    this.hasMovedLastStep = hasMoved;
    this.updateFrogSpots();
  }

  update() {
    const followFactor =
      1 - Math.exp(-DIP_FOLLOW_RATE_PER_SECOND * uGameDeltaTimeInSeconds.value);
    for (const { position, nearestThingPoint, dipCenter } of this.lilies) {
      const metersToThing = position.distanceTo(nearestThingPoint);
      const isInReach = metersToThing < DIP_FOLLOW_REACH_IN_METERS;
      dipCenter.lerp(nearestThingPoint, isInReach ? followFactor : 1);
    }
    if (!this.hasMoved && !this.hasMovedLastStep) return;
    this.updateLilyMatrices();
    this.hasMoved = false;
  }

  private pushLily(lily: Lily) {
    const { body, position, colliderRadius, nearestThingPoint } = lily;
    const thing = physics.findNearest(position, THINGS_THAT_PUSH);
    const thingBody = thing?.collider.parent();
    if (!thing || !thingBody) return;

    nearestThingPoint.copy(thing.point);
    const metersToThing = position.distanceTo(nearestThingPoint);
    if (metersToThing > PUSH_REACH_IN_METERS) return;

    const thingCenter = thing.collider.translation();
    this.awayFromThing.subVectors(position, thingCenter).setY(0);
    const nearestReach = Math.min(this.awayFromThing.length(), colliderRadius);
    this.awayFromThing.normalize();
    this.pushPoint.copy(position);
    this.pushPoint.addScaledVector(this.awayFromThing, -nearestReach);
    body.velocityAtPoint(this.pushPoint, this.pushPointVelocity);
    thingBody.linvel(this.thingVelocity);

    const pushFactor = 1 - metersToThing / PUSH_REACH_IN_METERS;
    const pushSpeed = pushFactor * motion.pushStrength * FIXED_DELTA_IN_SECONDS;
    const wakeRate = pushFactor * motion.wakeDrag * FIXED_DELTA_IN_SECONDS;
    this.impulse.subVectors(this.thingVelocity, this.pushPointVelocity);
    this.impulse.setY(0).multiplyScalar(wakeRate);
    this.impulse.addScaledVector(this.awayFromThing, pushSpeed);
    this.impulse.multiplyScalar(body.mass());
    body.applyImpulseAtPoint(this.impulse, this.pushPoint, true);
  }

  private checkLilyMotion() {
    let hasMoved = false;
    for (const { body } of this.lilies) {
      if (body.isSleeping()) continue;
      hasMoved = true;

      body.linvel(this.velocity);
      body.angvel(this.spin);
      const isDrifting =
        this.velocity.lengthSq() > MIN_DRIFT_SPEED_IN_METERS_PER_SECOND ** 2;
      const isSpinning =
        Math.abs(this.spin.y) > MIN_SPIN_SPEED_IN_RADIANS_PER_SECOND;
      if (!isDrifting && !isSpinning) body.sleep();
    }
    return hasMoved;
  }

  private updateLilyMatrices() {
    for (const { instanceId, pose, scale } of this.lilies) {
      pose.interpolate(this.renderPosition, this.renderRotation);
      this.lilyMatrix.compose(this.renderPosition, this.renderRotation, scale);
      this.pads.setMatrixAt(instanceId, this.lilyMatrix);
      this.stems.setMatrixAt(instanceId, this.lilyMatrix);
    }
    this.pads.instanceMatrix.needsUpdate = true;
    this.stems.instanceMatrix.needsUpdate = true;
  }

  private updateFrogSpots() {
    const swellTime =
      uGameTimeInSeconds.value * SWELL_SPEED_IN_RADIANS_PER_SECOND;
    for (const lily of this.lilies) {
      const { position, rotation, dipCenter } = lily;
      const { frogSpot, frogSpotOffset } = lily;
      frogSpot.copy(frogSpotOffset).applyQuaternion(rotation).add(position);
      const { x, z } = frogSpot;
      const metersToDip = frogSpot.distanceTo(dipCenter);
      const dipFactor =
        1 - MathUtils.smoothstep(metersToDip, 0, DIP_REACH_IN_METERS);
      const dip = dipFactor * uniforms.uDipDepth.value;
      const swellAlongX = Math.sin(
        x * SWELL_FREQUENCY_IN_RADIANS_PER_METER + swellTime,
      );
      const swellAlongZ = Math.sin(
        z * SWELL_FREQUENCY_IN_RADIANS_PER_METER - swellTime,
      );
      const swell = (swellAlongX + swellAlongZ) * uniforms.uSwell.value;
      frogSpot.y += swell - dip;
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
      label: "Dip depth (m)",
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
  nearestThingPoint: Vector3;
  dipCenter: Vector3;
  frogSpot: Vector3;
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
  [
    position: Node<"vec3">,
    rippleHeight: Node<"float">,
    dipCenter: Node<"vec3">,
  ],
  Node<"vec3">
>(([position, rippleHeight, dipCenter]) => {
  const swellTime = uGameTimeInSeconds.mul(SWELL_SPEED_IN_RADIANS_PER_SECOND);
  const swellPhaseX = position.x
    .mul(SWELL_FREQUENCY_IN_RADIANS_PER_METER)
    .add(swellTime);
  const swellPhaseZ = position.z
    .mul(SWELL_FREQUENCY_IN_RADIANS_PER_METER)
    .sub(swellTime);
  const swellAlongX = sin(swellPhaseX);
  const swellAlongZ = sin(swellPhaseZ);
  const swell = swellAlongX.add(swellAlongZ).mul(uniforms.uSwell);
  const rippleLift = rippleHeight.mul(uniforms.uRippleLift);
  const metersToDip = position.distance(dipCenter);
  const dipFactor = smoothstep(DIP_REACH_IN_METERS, 0, metersToDip);
  const lift = mix(rippleLift, uniforms.uDipDepth.negate(), dipFactor);
  const heightOffset = swell.add(lift);
  const surfaceOffset = vec3(0, heightOffset, 0);
  return position.add(surfaceOffset);
});
