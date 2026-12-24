import {
  BufferAttribute,
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Mesh,
  Object3D,
  Quaternion,
  Vector3,
} from "three";
import {
  Fn,
  attribute,
  cameraPosition,
  float,
  hash,
  instanceIndex,
  mix,
  normalWorld,
  positionLocal,
  positionWorld,
  uniform,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { placeAtAnchor } from "../landmarks/placeAtAnchor";
import { player } from "../player/Player";
import { playerConfig } from "../player/playerConfig";
import { uGameDeltaTimeInSeconds } from "../../engine/time/gameTime";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const BALL_COUNT = 7;
const BALL_RADIUS = 0.35;
const ICOSPHERE_DETAIL = 1;
const STAR_RING_RADIUS = 0.14;
const LAKE_BALL_INDEX = 6;
const HEXAGON_SOCKET_COUNT = 6;
const CENTER_SOCKET_NAME = "dragon-ball-socket-7";
const SOCKET_NAME_PREFIX = "dragon-ball-socket-";
const SHARD_MAX_DELAY = 0.35;
const SHARD_SPREAD = 2;
const STAR_STAGGER = 0.05;
const COLLECT_DISTANCE = playerConfig.RADIUS_IN_METERS + BALL_RADIUS;

const flight = {
  seconds: 1.6,
  arcMinHeight: 4,
  arcHeightPerMeter: 0.2,
};

const uniforms = {
  uTint: uniform(new Color(0.7, 0.45, 0.06).convertSRGBToLinear()),
  uTintDiffuseScale: uniform(1.74),
  uBorderColor: uniform(new Color(1, 0.27, 0).convertSRGBToLinear()),
  uBorderDiffuseScale: uniform(10),
  uBorderSharpness: uniform(0.99),
  uStarColor: uniform(new Color(1, 0.16, 0).convertSRGBToLinear()),
  uStarDiffuseScale: uniform(10),
  uSpecular: uniform(10),
  uShininess: uniform(500),
  uOpacity: uniform(0.5),
  uFlightStart: uniform(new Vector3()),
  uFlightEnd: uniform(new Vector3()),
  uFlightHeight: uniform(0),
  uFlightProgress: uniform(0),
  uFlightGlow: uniform(12),
};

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
  private starSettings = { scale: 1.5 };
  private balls: Object3D[] = [];
  private ballsMesh: InstancedMesh;
  private collectedBallIds = new Set<string>();
  private freeSocketNames: string[] = [];
  private stars: InstancedMesh;
  private flyingShards: Mesh;
  private flyingStars: InstancedMesh;
  private flyingBall: Object3D | null = null;

  constructor() {
    const { dragonBallsModel } = assets.resources;
    const star = assets.getMesh("dragon-ball-star", dragonBallsModel);
    const geometry = createShardedIcosphere();
    const ballMaterial = new DragonBallsMaterial();
    const starMaterial = new DragonBallStarsMaterial();
    for (let ballIndex = 0; ballIndex < BALL_COUNT; ballIndex++) {
      const ball = new Object3D();
      ball.name = `dragon-ball-${ballIndex + 1}`;
      placeAtAnchor(ball.name, [ball]);
      ball.updateMatrix();
      this.balls.push(ball);
    }
    this.ballsMesh = new InstancedMesh(geometry, ballMaterial, BALL_COUNT);
    this.ballsMesh.name = "dragon-balls";
    this.layBalls();
    stage.mainScene.add(this.ballsMesh);
    shadowCasters.add(this.ballsMesh);
    surfaceHeight.add(this.ballsMesh);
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

    const flyingStarsMaterial = new DragonBallFlyingStarsMaterial();
    this.flyingStars = new InstancedMesh(
      star.geometry,
      flyingStarsMaterial,
      BALL_COUNT,
    );
    this.flyingStars.name = "dragon-ball-flying-stars";
    this.flyingStars.frustumCulled = false;
    this.flyingStars.visible = false;

    stage.mainScene.add(this.stars, this.flyingShards, this.flyingStars);

    this.debug();
  }

  update() {
    const { flyingBall } = this;
    if (flyingBall) {
      const delta = uGameDeltaTimeInSeconds.value;
      const progress = uniforms.uFlightProgress.value + delta / flight.seconds;
      uniforms.uFlightProgress.value = Math.min(progress, 1);
      if (progress >= 1) this.land(flyingBall);
    }

    for (const ball of this.balls) {
      if (this.collectedBallIds.has(ball.name)) continue;
      const distanceSquared = ball.position.distanceToSquared(player.position);
      if (distanceSquared < COLLECT_DISTANCE ** 2) this.collect(ball);
    }
  }

  findClosestUncollected(point: Vector3) {
    let closestBall: Object3D | undefined;
    let shortestDistanceSquared = Infinity;
    for (const ball of this.balls) {
      if (this.collectedBallIds.has(ball.name)) continue;
      const distanceSquared = ball.position.distanceToSquared(point);
      if (distanceSquared >= shortestDistanceSquared) continue;
      shortestDistanceSquared = distanceSquared;
      closestBall = ball;
    }
    return closestBall?.position;
  }

  private collect(ball: Object3D) {
    const ballIndex = this.balls.indexOf(ball);
    const isLakeBall = ballIndex === LAKE_BALL_INDEX;
    const randomSlot = Math.random() * this.freeSocketNames.length;
    const socketSlot = Math.floor(randomSlot);
    const socketName = isLakeBall
      ? CENTER_SOCKET_NAME
      : this.freeSocketNames[socketSlot];
    const socket = stage.mainScene.getObjectByName(socketName);
    if (!socket) return;

    if (this.flyingBall) this.land(this.flyingBall);
    this.collectedBallIds.add(ball.name);
    if (!isLakeBall) this.freeSocketNames.splice(socketSlot, 1);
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

  private debug() {
    const folder = debugPanel.landmarks.addFolder({
      title: "Dragon Balls",
      expanded: false,
    });
    const ball = folder.addFolder({ title: "Ball", expanded: false });
    const stars = folder.addFolder({ title: "Stars", expanded: false });
    ball.addBinding(srgbColorTarget(uniforms.uTint.value), "value", {
      label: "Tint",
      view: "color",
      color: { type: "float" },
    });
    ball.addBinding(uniforms.uTintDiffuseScale, "value", {
      label: "Tint diffuse scale",
      min: 0,
      max: 10,
    });
    ball.addBinding(srgbColorTarget(uniforms.uBorderColor.value), "value", {
      label: "Border color",
      view: "color",
      color: { type: "float" },
    });
    ball.addBinding(uniforms.uBorderDiffuseScale, "value", {
      label: "Border diffuse scale",
      min: 0,
      max: 10,
    });
    ball.addBinding(uniforms.uBorderSharpness, "value", {
      label: "Border sharpness",
      min: 0.5,
      max: 8,
    });
    stars.addBinding(srgbColorTarget(uniforms.uStarColor.value), "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    stars.addBinding(uniforms.uStarDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 10,
    });
    stars
      .addBinding(this.starSettings, "scale", {
        label: "Scale",
        min: 0.25,
        max: 2,
        step: 0.01,
      })
      .on("change", this.layStars);
    ball.addBinding(uniforms.uSpecular, "value", {
      label: "Specular",
      min: 0,
      max: 10,
    });
    ball.addBinding(uniforms.uShininess, "value", {
      label: "Shininess",
      min: 1,
      max: 500,
    });
    ball.addBinding(uniforms.uOpacity, "value", {
      label: "Opacity",
      min: 0,
      max: 1,
    });
    folder.addBinding(uniforms.uFlightGlow, "value", {
      label: "Flight glow",
      min: 0,
      max: 30,
    });
  }
}

class DragonBallsMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const outward = normalWorld;
    const viewRay = positionWorld.sub(cameraPosition).normalize();
    const facing = outward.dot(viewRay).abs();
    const awayFromFacing = float(1).sub(facing);
    const border = awayFromFacing.pow(uniforms.uBorderSharpness);
    const tint = uniforms.uTint.mul(uniforms.uTintDiffuseScale);
    const borderColor = uniforms.uBorderColor.mul(uniforms.uBorderDiffuseScale);
    this.colorNode = mix(tint, borderColor, border);

    const { uLightDirection, sunRadiance } = atmosphere;
    const halfway = uLightDirection.sub(viewRay).normalize();
    const highlight = outward
      .dot(halfway)
      .saturate()
      .pow(uniforms.uShininess)
      .mul(uniforms.uSpecular);
    const sunHighlight = sunRadiance.mul(highlight);
    this.emissiveNode = sunHighlight;
    this.extraDirectSunNode = sunHighlight;

    this.transparent = true;
    this.opacityNode = uniforms.uOpacity;
  }
}

class DragonBallStarsMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    this.colorNode = uniforms.uStarColor.mul(uniforms.uStarDiffuseScale);
  }
}

class DragonBallShardsMaterial extends DragonBallsMaterial {
  constructor() {
    super();
    const { uFlightStart, uFlightEnd, uFlightHeight, uFlightProgress } =
      uniforms;
    // xyz -> shard center around the ball center, w -> shard index
    const shard = attribute<"vec4">("shard");
    const shardCenter = shard.xyz;
    const shardDelay = hash(shard.w).mul(SHARD_MAX_DELAY);
    const maxShardDelay = float(SHARD_MAX_DELAY);
    const shardProgress = getDelayedProgress(
      uFlightProgress,
      shardDelay,
      maxShardDelay,
    );
    const arcPoint = getArcPoint(
      uFlightStart,
      uFlightEnd,
      uFlightHeight,
      shardProgress,
    );
    const spreadScale = shardProgress.mul(SHARD_SPREAD).add(1);
    const spreadCenter = shardCenter.mul(spreadScale);
    const shrink = float(1).sub(shardProgress);
    const shrunkCorner = positionLocal.sub(shardCenter).mul(shrink);
    this.positionNode = arcPoint.add(spreadCenter).add(shrunkCorner);
    this.emissiveNode = uniforms.uBorderColor.mul(uniforms.uFlightGlow);
  }
}

class DragonBallFlyingStarsMaterial extends DragonBallStarsMaterial {
  constructor() {
    super();
    const { uFlightStart, uFlightEnd, uFlightHeight, uFlightProgress } =
      uniforms;
    const starDelay = float(instanceIndex).mul(STAR_STAGGER);
    const maxStarDelay = float(STAR_STAGGER * (BALL_COUNT - 1));
    const starProgress = getDelayedProgress(
      uFlightProgress,
      starDelay,
      maxStarDelay,
    );
    const arcPoint = getArcPoint(
      uFlightStart,
      uFlightEnd,
      uFlightHeight,
      starProgress,
    );
    const travel = arcPoint.sub(uFlightStart);
    this.positionNode = positionLocal.add(travel);
    this.emissiveNode = uniforms.uStarColor.mul(uniforms.uFlightGlow);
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

const getDelayedProgress = Fn<
  [progress: Node<"float">, delay: Node<"float">, maxDelay: Node<"float">],
  Node<"float">
>(([progress, delay, maxDelay]) => {
  const window = float(1).sub(maxDelay);
  const delayedProgress = progress.sub(delay).div(window);
  return delayedProgress.saturate();
});

const getArcPoint = Fn<
  [
    start: Node<"vec3">,
    end: Node<"vec3">,
    height: Node<"float">,
    progress: Node<"float">,
  ],
  Node<"vec3">
>(([start, end, height, progress]) => {
  const remaining = float(1).sub(progress);
  const lift = progress.mul(remaining).mul(4).mul(height);
  const groundPoint = mix(start, end, progress);
  const liftOffset = vec3(0, lift, 0);
  return groundPoint.add(liftOffset);
});
