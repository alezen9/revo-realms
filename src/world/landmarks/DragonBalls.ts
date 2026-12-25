import {
  Color,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Object3D,
  type Vector3,
} from "three";
import {
  cameraPosition,
  float,
  mix,
  normalWorld,
  positionWorld,
  uniform,
} from "three/tsl";
import { placeAtAnchor } from "./placeAtAnchor";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const BALL_COUNT = 7;
const BALL_RADIUS_IN_METERS = 0.35;
const BALL_DETAIL = 1;
const STAR_COUNT = 28;
const STAR_SCALE = 1.5;
const STAR_RING_RADIUS_IN_METERS = 0.14;

const uniforms = {
  uTint: uniform(new Color(0.7, 0.45, 0.06).convertSRGBToLinear()),
  uTintDiffuseScale: uniform(1.74),
  uBorderColor: uniform(new Color(1, 0.27, 0).convertSRGBToLinear()),
  uBorderDiffuseScale: uniform(10),
  uStarColor: uniform(new Color(1, 0.16, 0).convertSRGBToLinear()),
  uStarDiffuseScale: uniform(10),
  uSpecular: uniform(10),
  uShininess: uniform(500),
  uOpacity: uniform(0.5),
};

export class DragonBalls {
  private readonly positions: Vector3[] = [];

  constructor() {
    const { dragonBallsModel } = assets.resources;
    const star = assets.getMesh("dragon-ball-star", dragonBallsModel);
    const ballsMesh = new InstancedMesh(
      new IcosahedronGeometry(BALL_RADIUS_IN_METERS, BALL_DETAIL),
      new DragonBallsMaterial(),
      BALL_COUNT,
    );
    ballsMesh.name = "dragon-balls";
    const starsMesh = new InstancedMesh(
      star.geometry,
      new DragonBallStarsMaterial(),
      STAR_COUNT,
    );
    starsMesh.name = "dragon-ball-stars";
    starsMesh.count = 0;

    for (let ballIndex = 0; ballIndex < BALL_COUNT; ballIndex++) {
      const starCount = ballIndex + 1;
      const ball = new Object3D();
      placeAtAnchor(`dragon-ball-${starCount}`, [ball]);
      ball.updateMatrix();
      ballsMesh.setMatrixAt(ballIndex, ball.matrix);
      this.addStars(starsMesh, ball.matrix, starCount);
      this.positions.push(ball.position);
    }

    stage.mainScene.add(ballsMesh, starsMesh);
    shadowCasters.add(ballsMesh);
    surfaceHeight.add(ballsMesh);
    this.debug();
  }

  findClosest(point: Vector3) {
    let [closest] = this.positions;
    for (const position of this.positions) {
      const distanceSquared = position.distanceToSquared(point);
      if (distanceSquared < closest.distanceToSquared(point))
        closest = position;
    }
    return closest;
  }

  private addStars(
    starsMesh: InstancedMesh,
    ballMatrix: Matrix4,
    starCount: number,
  ) {
    const hasCenterStar = starCount === 1 || starCount >= 5;
    if (hasCenterStar) this.addStar(starsMesh, ballMatrix, 0, 0);
    const ringStarCount = hasCenterStar ? starCount - 1 : starCount;
    const isDiagonalRing = ringStarCount === 2 || ringStarCount === 4;
    const firstAngle = isDiagonalRing ? Math.PI / 4 : Math.PI / 2;
    for (let ringIndex = 0; ringIndex < ringStarCount; ringIndex++) {
      const angle = firstAngle + (ringIndex * Math.PI * 2) / ringStarCount;
      const x = Math.cos(angle) * STAR_RING_RADIUS_IN_METERS;
      const y = Math.sin(angle) * STAR_RING_RADIUS_IN_METERS;
      this.addStar(starsMesh, ballMatrix, x, y);
    }
  }

  private addStar(
    starsMesh: InstancedMesh,
    ballMatrix: Matrix4,
    x: number,
    y: number,
  ) {
    const starMatrix = new Matrix4()
      .makeScale(STAR_SCALE, STAR_SCALE, STAR_SCALE)
      .setPosition(x, y, 0)
      .premultiply(ballMatrix);
    starsMesh.setMatrixAt(starsMesh.count, starMatrix);
    starsMesh.count++;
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
  }
}

class DragonBallsMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const viewRay = positionWorld.sub(cameraPosition).normalize();
    const facing = normalWorld.dot(viewRay).abs();
    const border = float(1).sub(facing);
    const tint = uniforms.uTint.mul(uniforms.uTintDiffuseScale);
    const borderColor = uniforms.uBorderColor.mul(uniforms.uBorderDiffuseScale);
    this.colorNode = mix(tint, borderColor, border);

    const halfway = atmosphere.uLightDirection.sub(viewRay).normalize();
    const highlight = normalWorld
      .dot(halfway)
      .saturate()
      .pow(uniforms.uShininess)
      .mul(uniforms.uSpecular);
    const sunHighlight = atmosphere.sunRadiance.mul(highlight);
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
