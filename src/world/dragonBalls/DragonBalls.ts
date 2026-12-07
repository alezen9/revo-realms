import type { Assets } from "../../engine/assets/Assets";
import type { Stage } from "../../engine/render/Stage";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import {
  BufferAttribute,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  Vector3,
} from "three";

import { placeAtAnchor } from "../landmarks/placeAtAnchor";
import { playerConfig } from "../player/playerConfig";
import { config, flight, uniforms } from "./dragonBallsConfig";
import { debugDragonBalls } from "./dragonBallsDebug";
import {
  DragonBallFlyingStarsMaterial,
  DragonBallShardsMaterial,
  DragonBallsMaterial,
  DragonBallStarsMaterial,
} from "./DragonBallsMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import {
  shadowCasters,
  type ShadowCaster,
} from "../../engine/render/shadows/casters/ShadowCasters";

const {
  BALL_COUNT,
  BALL_RADIUS,
  ICOSPHERE_DETAIL,
  STAR_RING_RADIUS,
  LAKE_BALL_INDEX,
  HEXAGON_SOCKET_COUNT,
  CENTER_SOCKET_NAME,
  SOCKET_NAME_PREFIX,
} = config;
const COLLECT_DISTANCE = playerConfig.RADIUS_IN_METERS + BALL_RADIUS;
const starOffset = new Matrix4();
const starMatrix = new Matrix4();
const socketPosition = new Vector3();
const socketRotation = new Quaternion();
const socketScale = new Vector3();
const shardCorner = new Vector3();
const shardCenter = new Vector3();
const hiddenScale = new Vector3();
const ballMatrix = new Matrix4();

export class DragonBalls {
  private shadowSettings = { depthBias: 0 };
  private starSettings = { scale: 1.5 };
  private balls: Object3D[] = [];
  private ballsMesh: InstancedMesh;
  private ballsShadow: ShadowCaster;
  private collectedBallIds = new Set<string>();
  private freeSocketNames: string[] = [];
  private stars: InstancedMesh;
  private flyingShards: Mesh;
  private flyingStars: InstancedMesh;
  private flyingBall: Object3D | null = null;

  constructor(
    assets: Assets,
    private readonly stage: Stage,
    debugPanel: DebugPanel,
  ) {
    const { dragonBallsModel } = assets.resources;
    const star = assets.getMesh("dragon-ball-star", dragonBallsModel);
    const geometry = createShardedIcosphere();
    const ballMaterial = new DragonBallsMaterial();
    const starMaterial = new DragonBallStarsMaterial(atmosphere);
    for (let ballIndex = 0; ballIndex < BALL_COUNT; ballIndex++) {
      const ball = new Object3D();
      ball.name = `dragon-ball-${ballIndex + 1}`;
      placeAtAnchor(assets, ball.name, [ball]);
      ball.updateMatrix();
      this.balls.push(ball);
    }
    this.ballsMesh = new InstancedMesh(geometry, ballMaterial, BALL_COUNT);
    this.ballsMesh.name = "dragon-balls";
    this.layBalls();
    stage.mainScene.add(this.ballsMesh);
    this.ballsShadow = shadowCasters.add(this.ballsMesh, this.shadowSettings);
    for (let socket = 1; socket <= HEXAGON_SOCKET_COUNT; socket++)
      this.freeSocketNames.push(`${SOCKET_NAME_PREFIX}${socket}`);

    const starCapacity = (BALL_COUNT * (BALL_COUNT + 1)) / 2;
    this.stars = new InstancedMesh(star.geometry, starMaterial, starCapacity);
    this.stars.name = "dragon-ball-stars";
    this.layStars();

    const shardsMaterial = new DragonBallShardsMaterial();
    this.flyingShards = new Mesh(geometry, shardsMaterial);
    this.flyingShards.name = "dragon-ball-shards";
    this.flyingShards.frustumCulled = false;
    this.flyingShards.visible = false;

    const flyingStarsMaterial = new DragonBallFlyingStarsMaterial(atmosphere);
    this.flyingStars = new InstancedMesh(
      star.geometry,
      flyingStarsMaterial,
      BALL_COUNT,
    );
    this.flyingStars.name = "dragon-ball-flying-stars";
    this.flyingStars.frustumCulled = false;
    this.flyingStars.visible = false;

    stage.mainScene.add(this.stars, this.flyingShards, this.flyingStars);

    debugDragonBalls(
      debugPanel,
      [this.ballsShadow],
      this.shadowSettings,
      this.starSettings,
      this.layStars,
    );
  }

  update(delta: number, playerPosition: Vector3) {
    const { flyingBall } = this;
    if (flyingBall) {
      const progress = uniforms.uFlightProgress.value + delta / flight.seconds;
      uniforms.uFlightProgress.value = Math.min(progress, 1);
      if (progress >= 1) this.land(flyingBall);
    }

    for (const ball of this.balls) {
      if (this.collectedBallIds.has(ball.name)) continue;
      const distanceSquared = ball.position.distanceToSquared(playerPosition);
      if (distanceSquared < COLLECT_DISTANCE ** 2) this.collect(ball);
    }
  }

  private collect(ball: Object3D) {
    if (this.flyingBall) this.land(this.flyingBall);
    this.collectedBallIds.add(ball.name);
    const ballIndex = this.balls.indexOf(ball);

    let socketName = CENTER_SOCKET_NAME;
    const isLakeBall = ballIndex === LAKE_BALL_INDEX;
    if (!isLakeBall) {
      const randomSlot = Math.random() * this.freeSocketNames.length;
      const socketSlot = Math.floor(randomSlot);
      socketName = this.freeSocketNames[socketSlot];
      this.freeSocketNames.splice(socketSlot, 1);
    }
    const socket = this.stage.mainScene.getObjectByName(socketName);
    if (!socket) throw new Error(`Missing socket ${socketName}`);
    socket.updateWorldMatrix(true, false);
    socket.matrixWorld.decompose(socketPosition, socketRotation, socketScale);

    const distance = ball.position.distanceTo(socketPosition);
    const arcHeight = distance * flight.arcHeightPerMeter;
    uniforms.uFlightStart.value.copy(ball.position);
    uniforms.uFlightEnd.value.copy(socketPosition);
    uniforms.uFlightHeight.value = Math.max(arcHeight, flight.arcMinHeight);
    uniforms.uFlightProgress.value = 0;

    this.flyingStars.count = 0;
    this.layBallStars(this.flyingStars, ball.matrix, ballIndex);
    this.flyingStars.instanceMatrix.needsUpdate = true;
    this.flyingShards.visible = true;
    this.flyingStars.visible = true;
    this.flyingBall = ball;

    ball.visible = false;
    ball.position.copy(socketPosition);
    ball.quaternion.copy(socketRotation);
    ball.updateMatrix();
    this.layBalls();
    this.layStars();
  }

  private land(ball: Object3D) {
    ball.visible = true;
    this.flyingShards.visible = false;
    this.flyingStars.visible = false;
    this.flyingBall = null;
    this.layBalls();
    this.layStars();
  }

  private layBalls() {
    const { ballsMesh, balls } = this;
    for (let ballIndex = 0; ballIndex < balls.length; ballIndex++) {
      const ball = balls[ballIndex];
      ballMatrix.copy(ball.matrix);
      if (!ball.visible) ballMatrix.scale(hiddenScale);
      ballsMesh.setMatrixAt(ballIndex, ballMatrix);
    }
    ballsMesh.instanceMatrix.needsUpdate = true;
    ballsMesh.computeBoundingSphere();
  }

  private layStars = () => {
    const { stars, balls } = this;
    stars.count = 0;
    for (let ballIndex = 0; ballIndex < balls.length; ballIndex++) {
      const ball = balls[ballIndex];
      if (!ball.visible) continue;
      this.layBallStars(stars, ball.matrix, ballIndex);
    }
    stars.instanceMatrix.needsUpdate = true;
    stars.computeBoundingSphere();
  };

  private layBallStars(
    stars: InstancedMesh,
    ballMatrix: Matrix4,
    ballIndex: number,
  ) {
    const { scale } = this.starSettings;
    const starCount = ballIndex + 1;
    const hasCenterStar = starCount === 1 || starCount >= 5;
    if (hasCenterStar) {
      starOffset.makeScale(scale, scale, scale);
      starMatrix.multiplyMatrices(ballMatrix, starOffset);
      stars.setMatrixAt(stars.count, starMatrix);
      stars.count++;
    }
    const ringCount = starCount - Number(hasCenterStar);
    const isDiagonalRing = ringCount === 2 || ringCount === 4;
    const firstAngle = isDiagonalRing ? Math.PI / 4 : Math.PI / 2;
    for (let ringIndex = 0; ringIndex < ringCount; ringIndex++) {
      const angle = firstAngle + (ringIndex * Math.PI * 2) / ringCount;
      const ringX = Math.cos(angle) * STAR_RING_RADIUS;
      const ringY = Math.sin(angle) * STAR_RING_RADIUS;
      starOffset.makeScale(scale, scale, scale);
      starOffset.setPosition(ringX, ringY, 0);
      starMatrix.multiplyMatrices(ballMatrix, starOffset);
      stars.setMatrixAt(stars.count, starMatrix);
      stars.count++;
    }
  }
}

const createShardedIcosphere = () => {
  const geometry = new IcosahedronGeometry(BALL_RADIUS, ICOSPHERE_DETAIL);
  const positions = geometry.getAttribute("position");
  // xyz -> shard center around the ball center, w -> shard index
  const shards = new Float32Array(positions.count * 4);
  for (let vertex = 0; vertex < positions.count; vertex++) {
    const shardIndex = Math.floor(vertex / 3);
    const firstCorner = shardIndex * 3;
    shardCenter.fromBufferAttribute(positions, firstCorner);
    shardCorner.fromBufferAttribute(positions, firstCorner + 1);
    shardCenter.add(shardCorner);
    shardCorner.fromBufferAttribute(positions, firstCorner + 2);
    shardCenter.add(shardCorner);
    shardCenter.divideScalar(3);
    const { x, y, z } = shardCenter;
    shards.set([x, y, z, shardIndex], vertex * 4);
  }
  const shardAttribute = new BufferAttribute(shards, 4);
  geometry.setAttribute("shard", shardAttribute);
  return geometry;
};
