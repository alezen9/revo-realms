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
import { assets, eventBus, graphics, stage } from "../../systems";
import { gameTime } from "../../systems/time/gameTime";
import { realmConfig } from "../realmConfig";
import type { WaterRipples } from "../water/WaterRipples";
import { config, uniforms } from "./waterLiliesConfig";
import { debugWaterLilies } from "./waterLiliesDebug";
import {
  getLilyPosition,
  getPadUv,
  WaterLilyPadsMaterial,
} from "./WaterLilyPadsMaterial";
import { WaterLilyStemsMaterial } from "./WaterLilyStemsMaterial";

const {
  PERCH_Z,
  PERCH_CLEAR_RADIUS,
  CONTACT_RADIUS,
  PERCH_KICK_SPEED,
  BOB_SPEED,
  SWELL_FREQUENCY,
  SWELL_SPEED,
  DIP_RADIUS,
  PRESS_RATE,
  MAX_PRESS_HEIGHT,
  PUSH_RADIUS,
  MIN_DRIFT_SPEED,
} = config;

type LilyPerch = {
  position: Vector3;
  radius: number;
  type: "lily";
};

type Lily = {
  instanceId: number;
  home: Vector3;
  position: Vector3;
  velocity: Vector3;
  rotation: Quaternion;
  scale: Vector3;
  radius: number;
  contactRadius: number;
  perch: LilyPerch;
  perchOffset: Vector3;
  bobPhase: number;
};

export class WaterLilies {
  private lilies: Lily[] = [];
  private lilyPerches: LilyPerch[] = [];
  private pads: InstancedMesh;
  private stems: InstancedMesh;
  private surfaceHeight: number;
  private awayFromPlayer = new Vector3();
  private towardHome = new Vector3();
  private contactNormal = new Vector3();
  private relativeVelocity = new Vector3();
  private nextPosition = new Vector3();
  private kick = new Vector3();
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
      const perch: LilyPerch = {
        position: new Vector3(),
        radius: size * PERCH_CLEAR_RADIUS,
        type: "lily",
      };
      const instanceId = this.lilies.length;
      this.lilies.push({
        instanceId,
        home: position.clone(),
        position,
        velocity: new Vector3(),
        rotation,
        scale,
        radius: size / 2,
        contactRadius: size * CONTACT_RADIUS,
        perch,
        perchOffset: new Vector3(0, 0, PERCH_Z * size).applyQuaternion(
          rotation,
        ),
        bobPhase: getTslHash(instanceId) * Math.PI * 2,
      });
      this.lilyPerches.push(perch);
    }
    const [firstLily] = this.lilies;
    this.surfaceHeight = firstLily.home.y;

    const rippleHeight = ripples.sampleHeight(positionLocal.xz);
    const lilyPosition = getLilyPosition(positionLocal, rippleHeight);
    const padMaterial = new WaterLilyPadsMaterial(lilyPosition);
    const stemMaterial = new WaterLilyStemsMaterial(lilyPosition);
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    this.updateLilyMatrices();

    graphics.vsmPass.registerCaster(this.pads, {
      type: "dynamic",
      opacityNode: texture(assets.resources.waterLilyDiffuse, getPadUv()).a,
      positionNode: lilyPosition,
    });
    graphics.vsmPass.registerCaster(this.stems, {
      type: "dynamic",
      positionNode: lilyPosition,
    });
    this.updatePerches();

    eventBus.on("engine-render-update", this.onEngineUpdate);
    debugWaterLilies([padMaterial, stemMaterial]);
  }

  get perches(): readonly LilyPerch[] {
    return this.lilyPerches;
  }

  pushPerch(position: Vector3, direction: Vector3) {
    const lily = this.lilies.find((item) => item.perch.position === position);
    if (!lily) return;
    this.kick.set(-direction.x, 0, -direction.z).normalize();
    lily.velocity.addScaledVector(this.kick, PERCH_KICK_SPEED);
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
    const { uPlayerPosition, uPlayerPress } = uniforms;
    const heightAboveWater = player.position.y - this.surfaceHeight;
    const isPlayerAtSurface = heightAboveWater < MAX_PRESS_HEIGHT;
    const targetPress = isPlayerAtSurface ? 1 : 0;
    uPlayerPosition.value.copy(player.position);
    uPlayerPress.value = MathUtils.damp(
      uPlayerPress.value,
      targetPress,
      PRESS_RATE,
      delta,
    );

    this.accelerateLilies(player.position, delta);
    const hasMoved = this.moveLilies(delta);
    const hasSeparated = this.separateLilies();
    if (hasMoved || hasSeparated) this.updateLilyMatrices();
    this.updatePerches();
  };

  private accelerateLilies(playerPosition: Vector3, delta: number) {
    const { uPlayerPress, uPushStrength, uAnchorStiffness, uDrag } = uniforms;
    const dragFactor = Math.exp(-uDrag.value * delta);
    for (const { home, position, velocity } of this.lilies) {
      this.awayFromPlayer.subVectors(position, playerPosition).setY(0);
      const playerDistance = this.awayFromPlayer.length();
      const playerProximity = Math.max(0, 1 - playerDistance / PUSH_RADIUS);
      const playerPress = playerProximity * uPlayerPress.value;
      const pushSpeed = playerPress * uPushStrength.value * delta;
      this.awayFromPlayer.normalize();
      velocity.addScaledVector(this.awayFromPlayer, pushSpeed);

      this.towardHome.subVectors(home, position);
      const anchorSpeedPerMeter = uAnchorStiffness.value * delta;
      velocity.addScaledVector(this.towardHome, anchorSpeedPerMeter);
      velocity.multiplyScalar(dragFactor);
    }
  }

  private moveLilies(delta: number) {
    let hasMoved = false;
    for (const { position, velocity, radius } of this.lilies) {
      const speed = velocity.length();
      const isDrifting = speed > MIN_DRIFT_SPEED;
      if (!isDrifting) continue;

      this.nextPosition.copy(position).addScaledVector(velocity, delta);
      const isRimOnWater = this.isWater(
        this.nextPosition.x + (velocity.x / speed) * radius,
        this.nextPosition.z + (velocity.z / speed) * radius,
      );
      if (!isRimOnWater) {
        velocity.set(0, 0, 0);
        continue;
      }

      position.copy(this.nextPosition);
      hasMoved = true;
    }
    return hasMoved;
  }

  private separateLilies() {
    const { lilies } = this;
    let hasSeparated = false;
    for (let index = 0; index < lilies.length; index++) {
      const lily = lilies[index];
      for (
        let otherIndex = index + 1;
        otherIndex < lilies.length;
        otherIndex++
      ) {
        const other = lilies[otherIndex];
        this.contactNormal.subVectors(lily.position, other.position);
        const distance = this.contactNormal.length();
        const overlap = lily.contactRadius + other.contactRadius - distance;
        const isTouching = overlap > 0;
        if (!isTouching) continue;

        this.contactNormal.divideScalar(distance);
        lily.position.addScaledVector(this.contactNormal, overlap / 2);
        other.position.addScaledVector(this.contactNormal, -overlap / 2);
        hasSeparated = true;

        this.relativeVelocity.subVectors(lily.velocity, other.velocity);
        const closingSpeed = this.relativeVelocity.dot(this.contactNormal);
        const isClosing = closingSpeed < 0;
        if (!isClosing) continue;
        lily.velocity.addScaledVector(this.contactNormal, -closingSpeed / 2);
        other.velocity.addScaledVector(this.contactNormal, closingSpeed / 2);
      }
    }
    return hasSeparated;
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

  private updatePerches() {
    const { uBob, uSwell, uDipDepth, uPlayerPosition, uPlayerPress } = uniforms;
    const { x: playerX, z: playerZ } = uPlayerPosition.value;
    const swellTime = gameTime.value * SWELL_SPEED;
    for (const { position, perch, perchOffset, bobPhase } of this.lilies) {
      perch.position.copy(position).add(perchOffset);
      const { x, z } = perch.position;
      const bob = Math.sin(bobPhase + gameTime.value * BOB_SPEED) * uBob.value;
      const swellAlongX = Math.sin(x * SWELL_FREQUENCY + swellTime);
      const swellAlongZ = Math.sin(z * SWELL_FREQUENCY - swellTime);
      const swell = (swellAlongX + swellAlongZ) * uSwell.value;
      const playerDistance = Math.hypot(x - playerX, z - playerZ);
      const playerProximity =
        1 - MathUtils.smoothstep(playerDistance, 0, DIP_RADIUS);
      const playerPress = playerProximity * uPlayerPress.value;
      const dip = playerPress * uDipDepth.value;
      perch.position.y += bob + swell - dip;
    }
  }

  private isWater(x: number, z: number) {
    const { HALF_MAP_SIZE, MAP_SIZE } = realmConfig;
    const bits = assets.resources.waterMask;
    const resolution = Math.sqrt(bits.length * 8);
    const column = Math.floor(((x + HALF_MAP_SIZE) / MAP_SIZE) * resolution);
    const row = Math.floor(((z + HALF_MAP_SIZE) / MAP_SIZE) * resolution);
    const index = row * resolution + column;
    return (bits[index >> 3] & (1 << (index & 7))) !== 0;
  }
}

const getTslHash = (seed: number) => {
  const state = (Math.imul(seed, 747796405) + 2891336453) >>> 0;
  const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737);
  const hash = ((word >>> 22) ^ word) >>> 0;
  return hash / 2 ** 32;
};
