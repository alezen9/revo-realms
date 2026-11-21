import {
  InstancedMesh,
  type Material,
  MathUtils,
  Matrix4,
  Quaternion,
  Sphere,
  Vector2,
  Vector3,
} from "three";
import { positionLocal, texture } from "three/tsl";
import { type State } from "../../Game";
import { assets, eventBus, graphics, stage } from "../../systems";
import { gameTime } from "../../systems/time/gameTime";
import { realmConfig } from "../realmConfig";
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
  PERCH_PUSH_SPEED,
  BOB_SPEED,
  SWELL_FREQUENCY,
  SWELL_SPEED,
  DIP_RADIUS,
  PRESS_RATE,
  MAX_PRESS_HEIGHT,
  PUSH_RADIUS,
  MIN_DRIFT_SPEED,
  ACTIVE_MARGIN,
} = config;

type LilyPerch = {
  position: Vector3;
  radius: number;
  type: "lily";
};

type Lily = {
  instanceId: number;
  position: Vector3;
  rotation: Quaternion;
  scale: Vector3;
  radius: number;
  perch: LilyPerch;
  perchOffset: Vector3;
  bobPhase: number;
  velocity: Vector2;
};

export class WaterLilies {
  private lilies: Lily[] = [];
  private lilyPerches: LilyPerch[] = [];
  private pads: InstancedMesh;
  private stems: InstancedMesh;
  private activeArea = new Sphere();
  private awayFromPlayer = new Vector2();
  private lilyMatrix = new Matrix4();

  constructor() {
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
        position,
        rotation,
        scale,
        radius: size / 2,
        perch,
        perchOffset: new Vector3(0, 0, PERCH_Z * size).applyQuaternion(
          rotation,
        ),
        bobPhase: getBobPhase(instanceId),
        velocity: new Vector2(),
      });
      this.lilyPerches.push(perch);
    }

    const padMaterial = new WaterLilyPadsMaterial();
    const stemMaterial = new WaterLilyStemsMaterial();
    this.pads = this.createLilyMesh("lily-pad", padMaterial);
    this.stems = this.createLilyMesh("lily-stem", stemMaterial);
    for (const lily of this.lilies) this.updateLilyMatrix(lily);

    graphics.vsmPass.registerCaster(this.pads, {
      type: "dynamic",
      opacityNode: texture(assets.resources.waterLilyDiffuse, getPadUv()).a,
      positionNode: getLilyPosition(positionLocal),
    });
    graphics.vsmPass.registerCaster(this.stems, {
      type: "dynamic",
      positionNode: getLilyPosition(positionLocal),
    });

    this.activeArea.setFromPoints(this.lilies.map((lily) => lily.position));
    this.activeArea.radius += ACTIVE_MARGIN;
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
    lily.velocity
      .set(-direction.x, -direction.z)
      .normalize()
      .multiplyScalar(PERCH_PUSH_SPEED);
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
    const isPlayerNearLilies = this.activeArea.containsPoint(player.position);
    if (!isPlayerNearLilies) {
      this.updatePerches();
      return;
    }

    const { uPlayerPosition, uPlayerPress, uPushStrength, uPushDrag } =
      uniforms;
    const heightAboveWater = player.position.y - this.activeArea.center.y;
    const isPlayerAtSurface = heightAboveWater < MAX_PRESS_HEIGHT;
    uPlayerPosition.value.copy(player.position);
    uPlayerPress.value = MathUtils.damp(
      uPlayerPress.value,
      isPlayerAtSurface ? 1 : 0,
      PRESS_RATE,
      delta,
    );

    const drag = Math.exp(-uPushDrag.value * delta);
    for (const lily of this.lilies) {
      const { position, radius, velocity } = lily;
      this.awayFromPlayer.set(
        position.x - player.position.x,
        position.z - player.position.z,
      );
      const distance = this.awayFromPlayer.length();
      const nearness = Math.max(0, 1 - distance / PUSH_RADIUS);
      const push = uPlayerPress.value * nearness * uPushStrength.value * delta;
      velocity.add(this.awayFromPlayer.normalize().multiplyScalar(push));
      velocity.multiplyScalar(drag);
      const speed = velocity.length();
      const isDrifting = speed > MIN_DRIFT_SPEED;
      if (!isDrifting) continue;

      const nextX = position.x + velocity.x * delta;
      const nextZ = position.z + velocity.y * delta;
      const isRimOnWater = this.isWater(
        nextX + (velocity.x / speed) * radius,
        nextZ + (velocity.y / speed) * radius,
      );
      if (!isRimOnWater || this.isTouchingAnotherLily(lily, nextX, nextZ)) {
        velocity.set(0, 0);
        continue;
      }

      position.x = nextX;
      position.z = nextZ;
      this.updateLilyMatrix(lily);
    }
    this.updatePerches();
  };

  private updatePerches() {
    const { uBob, uSwell, uDipDepth, uPlayerPosition, uPlayerPress } = uniforms;
    const { x: playerX, z: playerZ } = uPlayerPosition.value;
    const dipDepth = uDipDepth.value * uPlayerPress.value;
    const swellTime = gameTime.value * SWELL_SPEED;
    for (const { position, perch, perchOffset, bobPhase } of this.lilies) {
      perch.position.copy(position).add(perchOffset);
      const { x, z } = perch.position;
      const bob = Math.sin(bobPhase + gameTime.value * BOB_SPEED) * uBob.value;
      const swellAlongX = Math.sin(x * SWELL_FREQUENCY + swellTime);
      const swellAlongZ = Math.sin(z * SWELL_FREQUENCY - swellTime);
      const swell = (swellAlongX + swellAlongZ) * uSwell.value;
      const distance = Math.hypot(x - playerX, z - playerZ);
      const dip =
        (1 - MathUtils.smoothstep(distance, 0, DIP_RADIUS)) * dipDepth;
      perch.position.y += bob + swell - dip;
    }
  }

  private updateLilyMatrix(lily: Lily) {
    const { instanceId, position, rotation, scale } = lily;
    this.lilyMatrix.compose(position, rotation, scale);
    this.pads.setMatrixAt(instanceId, this.lilyMatrix);
    this.pads.instanceMatrix.needsUpdate = true;
    this.stems.setMatrixAt(instanceId, this.lilyMatrix);
    this.stems.instanceMatrix.needsUpdate = true;
  }

  private isTouchingAnotherLily(lily: Lily, x: number, z: number) {
    for (const other of this.lilies) {
      const isSameLily = other === lily;
      if (isSameLily) continue;
      const touchDistance = lily.radius + other.radius;
      const distance = Math.hypot(x - other.position.x, z - other.position.z);
      const isTouching = distance < touchDistance;
      if (isTouching) return true;
    }
    return false;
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

const getBobPhase = (instanceId: number) => {
  // match the phase of the pad's three tsl hash(instanceIndex)
  const state = (Math.imul(instanceId, 747796405) + 2891336453) >>> 0;
  const word = Math.imul((state >>> ((state >>> 28) + 4)) ^ state, 277803737);
  const hash = ((word >>> 22) ^ word) >>> 0;
  return (hash / 2 ** 32) * Math.PI * 2;
};
