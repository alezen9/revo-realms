import { InstancedMesh, Matrix4, Object3D } from "three";
import { assets, graphics, stage } from "../../systems";
import { placeAtAnchor } from "../landmarks/placeAtAnchor";
import { config } from "./dragonBallsConfig";
import { debugDragonBalls } from "./dragonBallsDebug";
import {
  DragonBallsMaterial,
  DragonBallStarsMaterial,
} from "./DragonBallsMaterial";

const { BALL_COUNT, STAR_RING_RADIUS } = config;
const starOffset = new Matrix4();
const starMatrix = new Matrix4();

export class DragonBalls {
  private shadowSettings = { depthBias: 0 };
  private starSettings = { scale: 1.5 };
  private ballMatrices: Matrix4[] = [];
  private stars: InstancedMesh;

  constructor() {
    const { dragonBallsModel } = assets.resources;
    const sphere = assets.getMesh("dragon-ball", dragonBallsModel);
    const star = assets.getMesh("dragon-ball-star", dragonBallsModel);
    const ballMaterial = new DragonBallsMaterial();
    const starMaterial = new DragonBallStarsMaterial();
    const balls = new InstancedMesh(sphere.geometry, ballMaterial, BALL_COUNT);
    balls.name = "dragon-balls";
    for (let ballIndex = 0; ballIndex < BALL_COUNT; ballIndex++) {
      const ball = new Object3D();
      placeAtAnchor(`dragon-ball-${ballIndex + 1}`, [ball]);
      ball.updateMatrix();
      balls.setMatrixAt(ballIndex, ball.matrix);
      this.ballMatrices.push(ball.matrix);
    }

    const starCapacity = (BALL_COUNT * (BALL_COUNT + 1)) / 2;
    this.stars = new InstancedMesh(star.geometry, starMaterial, starCapacity);
    this.stars.name = "dragon-ball-stars";
    this.layStars();

    stage.mainScene.add(balls, this.stars);
    graphics.vsmPass.registerCaster(balls, this.shadowSettings);
    debugDragonBalls(
      balls,
      this.shadowSettings,
      this.starSettings,
      this.layStars,
      [ballMaterial, starMaterial],
    );
  }

  private layStars = () => {
    const { stars, ballMatrices } = this;
    const { scale } = this.starSettings;
    stars.count = 0;
    for (let ballIndex = 0; ballIndex < ballMatrices.length; ballIndex++) {
      const ballMatrix = ballMatrices[ballIndex];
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
        starOffset
          .makeScale(scale, scale, scale)
          .setPosition(
            Math.cos(angle) * STAR_RING_RADIUS,
            Math.sin(angle) * STAR_RING_RADIUS,
            0,
          );
        starMatrix.multiplyMatrices(ballMatrix, starOffset);
        stars.setMatrixAt(stars.count, starMatrix);
        stars.count++;
      }
    }
    stars.instanceMatrix.needsUpdate = true;
    stars.computeBoundingSphere();
  };
}
