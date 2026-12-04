import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import { MathUtils, Mesh, Object3D, Quaternion, Vector3 } from "three";
import type { Collider, RigidBody } from "@dimforge/rapier3d";
import type { Assets } from "../../assets/Assets";
import type { Input } from "../../app/Input";
import type { Physics } from "../../physics/Physics";
import type { BodyPose } from "../../physics/BodyPoses";
import type { Graphics } from "../../rendering/Graphics";
import type { Stage } from "../../rendering/scene/Stage";
import { PlayerBuoyancy } from "./PlayerBuoyancy";
import { PlayerCamera } from "./PlayerCamera";
import { createPlayerCollider } from "./playerCollider";
import { playerConfig as config, playerUniforms } from "./playerConfig";
import { debugPlayer } from "./playerDebug";
import { PlayerDeformation } from "./PlayerDeformation";
import { PlayerMaterial } from "./PlayerMaterial";
import { PlayerMovement } from "./PlayerMovement";

const ZERO_VELOCITY = { x: 0, y: 0, z: 0 };
const IDENTITY_ROTATION = new Quaternion();

type PlayerDependencies = {
  assets: Assets;
  stage: Stage;
  graphics: Graphics;
  physicsWorld: Physics;
  input: Input;
  debugPanel: DebugPanel;
};

export class Player {
  private mesh: Mesh;
  private visualRoot: Object3D;
  private rigidBody: RigidBody;
  private readonly physicsWorld: Physics;
  private readonly pose: BodyPose;
  private collider: Collider;

  private camera: PlayerCamera;
  private material;
  private buoyancy: PlayerBuoyancy;
  private movement: PlayerMovement;
  private deformation: PlayerDeformation;

  private angularVelocity = new Vector3();
  readonly physicsVelocity = new Vector3();
  private bodyRotation = new Quaternion();

  constructor({
    assets,
    stage,
    graphics,
    physicsWorld,
    input,
    debugPanel,
  }: PlayerDependencies) {
    this.material = new PlayerMaterial(assets, graphics);

    const shadowSettings = { depthBias: config.SHADOW_DEPTH_BIAS_METERS };
    this.camera = new PlayerCamera(stage.playerCamera);
    this.mesh = this.createCharacterMesh(assets);
    this.visualRoot = this.createVisualRoot(this.mesh);
    stage.mainScene.add(this.visualRoot);
    graphics.vsmPass.registerCaster(this.mesh, {
      id: "player",
      type: "dynamic",
      depthBias: shadowSettings.depthBias,
    });

    const { rigidBody, collider } = createPlayerCollider(physicsWorld);
    this.rigidBody = rigidBody;
    this.collider = collider;
    this.physicsWorld = physicsWorld;
    this.pose = physicsWorld.bindPose(rigidBody);

    this.deformation = new PlayerDeformation(
      this.visualRoot,
      this.mesh,
      rigidBody,
    );
    this.buoyancy = new PlayerBuoyancy(rigidBody, assets.resources.waterMask);
    this.movement = new PlayerMovement(
      rigidBody,
      this.buoyancy,
      physicsWorld,
      input,
    );
    debugPlayer(graphics, debugPanel, this.collider, shadowSettings);
  }

  private createCharacterMesh(assets: Assets) {
    const mesh = assets
      .getMesh("football", assets.resources.footballModel)
      .clone();
    mesh.material = this.material;
    mesh.position.set(0, 0, 0);
    return mesh;
  }

  private createVisualRoot(mesh: Mesh) {
    const visualRoot = new Object3D();
    visualRoot.position.copy(config.PLAYER_INITIAL_POSITION);
    visualRoot.add(mesh);
    return visualRoot;
  }

  beforePhysics(delta: number) {
    this.buoyancy.update(delta, this.physicsPosition);
    const hasJumped = this.movement.update(delta);
    if (hasJumped) this.deformation.noteJump();
    this.rigidBody.linvel(this.physicsVelocity);
  }

  afterPhysics(delta: number) {
    this.rigidBody.linvel(this.physicsVelocity);
    if (this.needsRespawn) return;

    const { movement } = this;

    movement.updateGrounding();
    this.deformation.update(
      delta,
      movement.isGrounded,
      this.buoyancy.isInWater,
      movement.forward,
    );
  }

  update(delta: number, alpha: number) {
    const { yaw, previousYaw } = this.movement;
    const {
      SPIN_BLUR_START_IN_RADIANS_PER_SECOND: blurStart,
      SPIN_BLUR_FULL_IN_RADIANS_PER_SECOND: blurFull,
    } = config;

    this.pose.interpolate(alpha, this.visualRoot.position, this.bodyRotation);
    this.deformation.apply(delta, this.bodyRotation);

    const yawOffset = yaw - previousYaw;
    const shortestYawOffset = Math.atan2(
      Math.sin(yawOffset),
      Math.cos(yawOffset),
    );
    const interpolatedYaw = previousYaw + shortestYawOffset * alpha;
    this.camera.update(delta, this.visualRoot.position, interpolatedYaw);

    this.rigidBody.angvel(this.angularVelocity);
    const spinRate = this.angularVelocity.length();
    playerUniforms.uSpinFactor.value = MathUtils.smoothstep(
      spinRate,
      blurStart,
      blurFull,
    );
  }

  get needsRespawn() {
    return this.physicsPosition.y <= config.RESET_Y_IN_METERS;
  }

  teleport(position: Vector3) {
    this.rigidBody.setLinvel(ZERO_VELOCITY, false);
    this.rigidBody.setAngvel(ZERO_VELOCITY, false);
    this.physicsWorld.teleport(this.rigidBody, position, IDENTITY_ROTATION);
    this.physicsVelocity.set(0, 0, 0);
    this.bodyRotation.identity();
    this.visualRoot.position.copy(position);
    this.deformation.reset();

    this.camera.snap(position, this.movement.yaw);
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

  get yaw() {
    return this.movement.yaw;
  }

  get radius() {
    return config.RADIUS_IN_METERS;
  }
}
