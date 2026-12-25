import { MathUtils, Mesh, Object3D, Quaternion, Vector3 } from "three";
import {
  float,
  mix,
  normalMap,
  normalWorld,
  texture,
  uniform,
  uv,
  vec3,
} from "three/tsl";
import {
  CoefficientCombineRule,
  ColliderDesc,
  RigidBodyDesc,
  type Collider,
  type RigidBody,
} from "@dimforge/rapier3d";
import { UP } from "../axes";
import type { BodyPose } from "../../engine/physics/BodyPose";
import { PlayerBuoyancy } from "./PlayerBuoyancy";
import { PlayerCamera } from "./PlayerCamera";
import { playerConfig as config, playerUniforms } from "./playerConfig";
import { debugPlayer } from "./playerDebug";
import { PlayerDeformation } from "./PlayerDeformation";
import { PlayerMovement } from "./PlayerMovement";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { eventBus } from "../../engine/events/EventBus";
import { fixedStep } from "../../engine/time/FixedStep";
import { physics } from "../../engine/physics/Physics";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";

const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };
const IDENTITY_ROTATION = new Quaternion();

export class Player {
  private mesh: Mesh;
  private visualRoot: Object3D;
  private rigidBody: RigidBody;
  private readonly pose: BodyPose;
  private collider: Collider;

  private camera: PlayerCamera;
  private buoyancy: PlayerBuoyancy;
  private movement: PlayerMovement;
  private deformation: PlayerDeformation;

  private angularVelocity = new Vector3();
  readonly physicsVelocity = new Vector3();
  readonly uPosition = uniform(config.PLAYER_INITIAL_POSITION.clone());
  readonly uIsGrounded = uniform(0);
  private bodyRotation = new Quaternion();

  constructor() {
    this.camera = new PlayerCamera(stage.mainCamera);
    this.mesh = this.createMesh();
    this.visualRoot = new Object3D();
    this.visualRoot.position.copy(config.PLAYER_INITIAL_POSITION);
    this.uPosition.value = this.visualRoot.position;
    this.visualRoot.add(this.mesh);
    stage.mainScene.add(this.visualRoot);
    shadowCasters.add(this.mesh);
    surfaceHeight.add(this.mesh);

    // physics
    const { x, y, z } = config.PLAYER_INITIAL_POSITION;
    const rigidBodyDesc = RigidBodyDesc.dynamic()
      .setTranslation(x, y, z)
      .setAngularDamping(config.ANGULAR_DAMPING_IN_INVERSE_SECONDS);
    const rigidBody = physics.addBody(rigidBodyDesc);
    const colliderDesc = ColliderDesc.ball(config.RADIUS_IN_METERS)
      .setRestitution(config.RESTITUTION)
      .setRestitutionCombineRule(CoefficientCombineRule.Average)
      .setFriction(config.FRICTION)
      .setFrictionCombineRule(CoefficientCombineRule.Min)
      .setMass(config.MASS_IN_KILOGRAMS)
      .setCollisionGroups(getCollisionGroups("player"));
    this.rigidBody = rigidBody;
    this.collider = physics.addCollider(colliderDesc, rigidBody);
    this.pose = physics.bindPose(rigidBody);

    this.deformation = new PlayerDeformation(
      this.visualRoot,
      this.mesh,
      rigidBody,
    );
    this.buoyancy = new PlayerBuoyancy(rigidBody);
    this.movement = new PlayerMovement(rigidBody, this.buoyancy);
    debugPlayer(this.collider);
  }

  private createMesh() {
    const mesh = assets
      .getMesh("football", assets.resources.footballModel)
      .clone();
    mesh.material = new PlayerMaterial();
    mesh.position.set(0, 0, 0);
    return mesh;
  }

  beforePhysics() {
    this.buoyancy.update(this.physicsPosition);
    const hasJumped = this.movement.update();
    if (hasJumped) this.deformation.noteJump();
    this.rigidBody.linvel(this.physicsVelocity);
  }

  afterPhysics() {
    this.rigidBody.linvel(this.physicsVelocity);
    const hasFallenOffTheWorld =
      this.physicsPosition.y <= config.RESET_Y_IN_METERS;
    if (hasFallenOffTheWorld) this.teleport(config.PLAYER_INITIAL_POSITION);

    const { movement } = this;

    movement.updateGrounding();
    this.deformation.update(
      movement.isGrounded,
      this.buoyancy.isInWater,
      movement.forwardDirection,
    );
  }

  update() {
    const { yawInRadians, previousYawInRadians } = this.movement;
    const {
      SPIN_BLUR_START_IN_RADIANS_PER_SECOND: blurStart,
      SPIN_BLUR_FULL_IN_RADIANS_PER_SECOND: blurFull,
    } = config;

    this.pose.interpolate(this.visualRoot.position, this.bodyRotation);
    this.deformation.apply(this.bodyRotation);
    this.uIsGrounded.value = Number(this.isGrounded);

    const yawOffset = yawInRadians - previousYawInRadians;
    const shortestYawOffset = Math.atan2(
      Math.sin(yawOffset),
      Math.cos(yawOffset),
    );
    const interpolatedYaw =
      previousYawInRadians + shortestYawOffset * fixedStep.progressToNextStep;
    this.camera.update(this.visualRoot.position, interpolatedYaw);
    const { x, z } = this.visualRoot.position;
    eventBus.emit("game-player-pose", x, z, yawInRadians);

    this.rigidBody.angvel(this.angularVelocity);
    const spinRate = this.angularVelocity.length();
    playerUniforms.uSpinFactor.value = MathUtils.smoothstep(
      spinRate,
      blurStart,
      blurFull,
    );
  }

  kick(velocity: Vector3) {
    this.angularVelocity.crossVectors(UP, velocity);
    this.angularVelocity.divideScalar(config.RADIUS_IN_METERS);
    this.rigidBody.setLinvel(velocity, true);
    this.rigidBody.setAngvel(this.angularVelocity, true);
  }

  teleport(position: Vector3) {
    this.rigidBody.setLinvel(ZERO_VELOCITY, false);
    this.rigidBody.setAngvel(ZERO_VELOCITY, false);
    physics.teleport(this.rigidBody, position, IDENTITY_ROTATION);
    this.physicsVelocity.set(0, 0, 0);
    this.bodyRotation.identity();
    this.visualRoot.position.copy(position);
    this.deformation.reset();

    this.camera.snap(position, this.movement.yawInRadians);
    this.buoyancy.reset(position);
    this.movement.reset();
  }

  get position() {
    return this.visualRoot.position;
  }

  get physicsPosition() {
    return this.pose.position;
  }

  get isInWater() {
    return this.buoyancy.isInWater;
  }

  get isGrounded() {
    return this.movement.isGrounded;
  }

  get radius() {
    return config.RADIUS_IN_METERS;
  }
}

class PlayerMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const { SPIN_NORMAL_SCALE, SPIN_NORMAL_SCALE_MIN } = config;
    const { uDiffuseScale, uSpinFactor, uSpinBlurMax, uSunTintStrength } =
      playerUniforms;

    this.flatShading = false;

    const blurAmount = uSpinFactor.mul(uSpinBlurMax);

    const baseColor = texture(assets.resources.playerDiffuse, uv())
      .blur(blurAmount)
      .mul(uDiffuseScale);
    const { uLightDirection, sunColor } = atmosphere;
    const sunFacing = normalWorld.dot(uLightDirection).clamp();
    const sunTint = mix(vec3(1), sunColor, sunFacing.mul(uSunTintStrength));
    this.colorNode = baseColor.mul(sunTint);

    const normal = texture(assets.resources.playerNormal, uv()).blur(
      blurAmount,
    );
    const normalScale = mix(
      float(SPIN_NORMAL_SCALE),
      float(SPIN_NORMAL_SCALE_MIN),
      uSpinFactor,
    );
    this.normalNode = normalMap(normal, normalScale);
  }
}

export const player = new Player();
