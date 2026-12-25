import { ColliderDesc } from "@dimforge/rapier3d";
import {
  Box3,
  BoxGeometry,
  Color,
  DoubleSide,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from "three";
import {
  cross,
  faceDirection,
  float,
  Fn,
  instanceIndex,
  mat3,
  mix,
  normalGeometry,
  normalMap,
  positionGeometry,
  positionLocal,
  select,
  step,
  texture,
  transformNormalToView,
  uniform,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { ClothCompute, getPlaneCell } from "../cloth/ClothCompute";
import { UP } from "../axes";
import { player } from "../player/Player";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { computePass } from "../../engine/render/compute/ComputePass";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const ORIGIN = new Vector3(10, 0, -196);
const SIMULATION_DISTANCE_IN_METERS = 80;

const LINE_HEIGHT_IN_METERS = 6;
const LINE_SAG_IN_METERS = 0.45;
const LINE_WIDTH_IN_METERS = 0.06;
const POST_LEAN_IN_METERS = 0.45;
const POST_RADIUS_IN_METERS = 0.08;
const SHIRT_WIDTH_IN_METERS = 3.2;
const SHIRT_HEIGHT_IN_METERS = 2.8;
const CLIP_SIZE_IN_METERS = new Vector3(0.1, 0.3, 0.06);
const CLIP_TOP_IN_METERS = 0.05;
const REACH_IN_METERS = 3.5;

// row 0 -> fixed points between the posts
// row 1 -> line
// row 2 and below -> shirts
const LINE_ROW = 1;
const FIRST_SHIRT_ROW = 2;
const SHIRT_COUNT = 5;
const SHIRT_COLUMNS = 18;
const SHIRT_ROWS = 16;
const GAP_COLUMNS = 2;
const COLUMNS_PER_SHIRT = GAP_COLUMNS + SHIRT_COLUMNS + 1;
const SHIRT_CENTER_COLUMN = GAP_COLUMNS + SHIRT_COLUMNS / 2;
const CLIP_OFFSET_COLUMNS = 4;
const CLIP_BOTTOM_ROW = FIRST_SHIRT_ROW + 2;
const COLUMNS = SHIRT_COUNT * COLUMNS_PER_SHIRT + GAP_COLUMNS - 1;
const ROWS = FIRST_SHIRT_ROW + SHIRT_ROWS;
const CELL_WIDTH_IN_METERS = SHIRT_WIDTH_IN_METERS / SHIRT_COLUMNS;
const CELL_HEIGHT_IN_METERS = SHIRT_HEIGHT_IN_METERS / SHIRT_ROWS;
const LINE_LENGTH_IN_METERS = COLUMNS * CELL_WIDTH_IN_METERS;

const FIXED_PIECE = 0;
const LINE_PIECE = 1;
const FIRST_SHIRT_PIECE = 2;

const uniforms = {
  uShirtDiffuseScale: uniform(1.25),
  uShirtNormalScale: uniform(1),
  uPostDiffuseScale: uniform(1),
  uLineColor: uniform(new Color(0.75, 0.72, 0.64)),
  uClipColor: uniform(new Color(0.85, 0.5, 0.2)),
};

export class Clothesline {
  private readonly cloth = new ClothCompute({
    name: "Clothesline",
    columns: COLUMNS,
    rows: ROWS,
    dragFactor: 1,
    paddingInMeters: 0.3,
    origin: ORIGIN,
    reach: new Box3(
      new Vector3(
        -LINE_LENGTH_IN_METERS / 2 - REACH_IN_METERS,
        0,
        -REACH_IN_METERS,
      ),
      new Vector3(
        LINE_LENGTH_IN_METERS / 2 + REACH_IN_METERS,
        LINE_HEIGHT_IN_METERS + REACH_IN_METERS,
        REACH_IN_METERS,
      ),
    ),
    getFlatPosition,
    getStartPosition,
    getFreeAxes,
    getAnchorCell,
    getLinkFactor,
  });

  constructor() {
    const postMaterial = new ClotheslinePostMaterial();
    this.createPost(postMaterial, 1);
    this.createPost(postMaterial, -1);
    this.createLine();
    this.createShirts();
    this.createClips();
    computePass.add(this.cloth);

    this.debug();
  }

  private createPost(material: ClotheslinePostMaterial, leanSide: number) {
    const { clotheslinePostModel } = assets.resources;
    const post = assets
      .getMesh("clothesline-post", clotheslinePostModel)
      .clone(false);
    const topX = (-leanSide * LINE_LENGTH_IN_METERS) / 2;
    const lean = leanSide * POST_LEAN_IN_METERS;
    post.position.copy(ORIGIN);
    post.position.x += topX - lean;
    post.rotation.y = leanSide > 0 ? 0 : Math.PI;
    post.material = material;
    stage.mainScene.add(post);
    shadowCasters.add(post);

    // physics
    const axis = new Vector3(lean, LINE_HEIGHT_IN_METERS, 0);
    const center = post.position.clone().addScaledVector(axis, 0.5);
    const rotation = new Quaternion().setFromUnitVectors(UP, axis.normalize());
    const colliderDesc = ColliderDesc.cylinder(
      LINE_HEIGHT_IN_METERS / 2,
      POST_RADIUS_IN_METERS,
    )
      .setTranslation(...center.toArray())
      .setRotation(rotation)
      .setRestitution(0.4)
      .setCollisionGroups(getCollisionGroups("clotheslinePost"));
    physics.addCollider(colliderDesc);
  }

  private createLine() {
    const geometry = new PlaneGeometry(1, 1, COLUMNS, 1);
    this.cloth.setBounds(geometry);
    const line = new Mesh(geometry, new ClotheslineMaterial(this.cloth));
    line.position.copy(ORIGIN);
    stage.mainScene.add(line);
    shadowCasters.add(line, {
      positionNode: getLinePosition(this.cloth, positionLocal),
    });
  }

  private createShirts() {
    const geometry = new PlaneGeometry(1, 1, SHIRT_COLUMNS, SHIRT_ROWS);
    this.cloth.setBounds(geometry);
    const shirts = new Mesh(geometry, new ShirtMaterial(this.cloth));
    shirts.count = SHIRT_COUNT;
    shirts.position.copy(ORIGIN);
    stage.mainScene.add(shirts);
    const cell = getShirtCell(positionLocal, instanceIndex);
    shadowCasters.add(shirts, {
      positionNode: this.cloth.getPoint(cell),
      getMaskUv: getFrontPrintUv,
    });
  }

  private createClips() {
    const { x, y, z } = CLIP_SIZE_IN_METERS;
    const geometry = new BoxGeometry(x, y, z);
    geometry.translate(0, CLIP_TOP_IN_METERS - y / 2, 0);
    this.cloth.setBounds(geometry);
    const clips = new Mesh(geometry, new ClipMaterial(this.cloth));
    clips.count = SHIRT_COUNT * 2;
    clips.position.copy(ORIGIN);
    stage.mainScene.add(clips);
  }

  update() {
    const isPlayerNear =
      player.position.distanceToSquared(ORIGIN) <
      SIMULATION_DISTANCE_IN_METERS ** 2;
    this.cloth.isActive = isPlayerNear;
    if (isPlayerNear) this.cloth.update();
  }

  private debug() {
    const folder = debugPanel.landmarks.addFolder({
      title: "Clothesline",
      expanded: false,
    });
    folder.addBinding(uniforms.uShirtDiffuseScale, "value", {
      label: "Shirt diffuse scale",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uShirtNormalScale, "value", {
      label: "Shirt normal scale",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uPostDiffuseScale, "value", {
      label: "Post diffuse scale",
      min: 0,
      max: 3,
    });
    folder.addBinding(uniforms.uLineColor, "value", {
      label: "Line color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uClipColor, "value", {
      label: "Clip color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(this.cloth.uWindStrength, "value", {
      label: "Wind strength",
      min: 0,
      max: 2,
    });
    folder.addBinding(this.cloth.uDrag, "value", {
      label: "Drag",
      min: 0,
      max: 10,
    });
    folder.addBinding(this.cloth.uGravity, "value", {
      label: "Gravity",
      min: 0,
      max: 20,
    });
    folder.addBinding(this.cloth.uDamping, "value", {
      label: "Damping",
      min: 0,
      max: 8,
    });
    folder.addBinding(this.cloth.obstacles.uPaddingInMeters, "value", {
      label: "Collision padding",
      min: 0,
      max: 1,
    });
  }
}

class ClotheslinePostMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const { clotheslinePostDiffuse, clotheslinePostNormal } = assets.resources;

    const diffuse = texture(clotheslinePostDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uPostDiffuseScale);

    const normal = texture(clotheslinePostNormal, uv());
    this.normalNode = normalMap(normal.rgb);
  }
}

class ClotheslineMaterial extends RevoLambertMaterial {
  constructor(cloth: ClothCompute) {
    super();
    this.side = DoubleSide;

    this.positionNode = getLinePosition(cloth, positionGeometry);

    this.normalNode = transformNormalToView(vec3(0, 1, 0));

    this.colorNode = uniforms.uLineColor;
  }
}

class ShirtMaterial extends RevoLambertMaterial {
  constructor(cloth: ClothCompute) {
    super();
    this.side = DoubleSide;
    this.alphaTest = 0.5;
    const { footballJerseysDiffuse, footballJerseysNormal } = assets.resources;

    const cell = getShirtCell(positionGeometry, instanceIndex);
    this.positionNode = cloth.getPoint(cell);

    const frontUv = getFrontPrintUv(uv());
    const isBack = step(faceDirection, 0);
    const printUv = vec2(frontUv.x.mul(faceDirection).add(isBack), frontUv.y);
    const diffuse = texture(footballJerseysDiffuse, printUv).depth(
      instanceIndex,
    );
    this.colorNode = diffuse.rgb.mul(uniforms.uShirtDiffuseScale);

    this.opacityNode = diffuse.a;

    const smoothNormal = varying(transformNormalToView(cloth.getNormal(cell)));
    const smoothTangent = varying(
      transformNormalToView(cloth.getTangent(cell)),
    );
    const normal = smoothNormal.normalize().mul(faceDirection);
    const tangent = smoothTangent.normalize().mul(faceDirection);
    const bitangent = normal.cross(tangent).normalize();
    const texel = texture(footballJerseysNormal, printUv).depth(instanceIndex);
    const bump = texel.xyz.mul(2).sub(1);
    const detail = vec3(bump.xy.mul(uniforms.uShirtNormalScale), bump.z);
    this.normalNode = mat3(tangent, bitangent, normal).mul(detail).normalize();
  }
}

class ClipMaterial extends RevoLambertMaterial {
  constructor(cloth: ClothCompute) {
    super();

    const shirt = float(instanceIndex.div(2));
    const isRight = float(instanceIndex.mod(2));
    const clipColumn = getClipColumn(shirt, isRight);
    const linePoint = cloth.getPoint(vec2(clipColumn, LINE_ROW));
    const bottomCell = vec2(clipColumn, CLIP_BOTTOM_ROW);
    const up = linePoint.sub(cloth.getPoint(bottomCell)).normalize();
    const front = cross(cloth.getTangent(bottomCell), up).normalize();
    const turn = mat3(cross(up, front), up, front);
    this.positionNode = linePoint.add(turn.mul(positionGeometry));

    this.normalNode = varying(transformNormalToView(turn.mul(normalGeometry)));

    this.colorNode = uniforms.uClipColor;
  }
}

const getLinePosition = (cloth: ClothCompute, planePosition: Node<"vec3">) => {
  const column = getPlaneCell(planePosition, vec2(COLUMNS, 1)).x;
  const sideOffset = planePosition.y.mul(LINE_WIDTH_IN_METERS);
  const linePoint = cloth.getPoint(vec2(column, LINE_ROW));
  return linePoint.add(vec3(0, 0, sideOffset));
};

const getShirtCell = Fn<
  [planePosition: Node<"vec3">, shirt: Node<"uint">],
  Node<"vec2">
>(([planePosition, shirt]) => {
  const cell = getPlaneCell(planePosition, vec2(SHIRT_COLUMNS, SHIRT_ROWS));
  const firstColumn = float(shirt).mul(COLUMNS_PER_SHIRT).add(GAP_COLUMNS);
  return cell.add(vec2(firstColumn, FIRST_SHIRT_ROW));
});

const getFrontPrintUv = Fn<[planeUv: Node<"vec2">], Node<"vec2">>(([planeUv]) =>
  vec2(planeUv.x.mul(0.5), float(1).sub(planeUv.y)),
);

const getShirt = Fn<[cell: Node<"vec2">], Node<"float">>(([cell]) =>
  cell.x.add(0.5).div(COLUMNS_PER_SHIRT).floor(),
);

const getShirtColumn = Fn<[cell: Node<"vec2">], Node<"float">>(([cell]) =>
  cell.x.sub(getShirt(cell).mul(COLUMNS_PER_SHIRT)),
);

const getClipColumn = Fn<
  [shirt: Node<"float">, isRight: Node<"float">],
  Node<"float">
>(([shirt, isRight]) => {
  const centerColumn = shirt.mul(COLUMNS_PER_SHIRT).add(SHIRT_CENTER_COLUMN);
  return centerColumn.add(
    mix(-CLIP_OFFSET_COLUMNS, CLIP_OFFSET_COLUMNS, isRight),
  );
});

const getPiece = Fn<[cell: Node<"vec2">], Node<"float">>(([cell]) => {
  const isGap = getShirtColumn(cell).lessThan(GAP_COLUMNS);
  const shirtPiece = getShirt(cell).add(FIRST_SHIRT_PIECE);
  const hangingPiece = select(isGap, FIXED_PIECE, shirtPiece);
  const isLine = cell.y.equal(LINE_ROW);
  const piece = select(isLine, LINE_PIECE, hangingPiece);
  return select(cell.y.lessThan(LINE_ROW), FIXED_PIECE, piece);
});

const getFlatPosition = Fn<[cell: Node<"vec2">], Node<"vec2">>(([cell]) => {
  const centerRatio = cell.x.div(COLUMNS).mul(2).sub(1);
  const parabola = float(1).sub(centerRatio.mul(centerRatio));
  const isHanging = step(LINE_ROW, cell.y);
  const sag = parabola.mul(LINE_SAG_IN_METERS).mul(isHanging);
  const shirtRow = cell.y.sub(FIRST_SHIRT_ROW).max(0);
  const belowLine = shirtRow.mul(CELL_HEIGHT_IN_METERS);
  return vec2(cell.x.mul(CELL_WIDTH_IN_METERS), sag.add(belowLine));
});

const getStartPosition = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
  const flatPosition = getFlatPosition(cell);
  const x = flatPosition.x.sub(LINE_LENGTH_IN_METERS / 2);
  const y = float(LINE_HEIGHT_IN_METERS).sub(flatPosition.y);
  return vec3(x, y, 0);
});

const getFreeAxes = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
  const piece = getPiece(cell);
  const isHanging = step(LINE_PIECE, piece);
  const isShirt = step(FIRST_SHIRT_PIECE, piece);
  return vec3(isShirt, isHanging, isHanging);
});

const getAnchorCell = Fn<[cell: Node<"vec2">], Node<"vec2">>(([cell]) => {
  const isRight = step(SHIRT_CENTER_COLUMN, getShirtColumn(cell));
  const clipColumn = getClipColumn(getShirt(cell), isRight);
  const isLine = cell.y.equal(LINE_ROW);
  return vec2(select(isLine, cell.x, clipColumn), 0);
});

const getLinkFactor = Fn<
  [cell: Node<"vec2">, neighborCell: Node<"vec2">],
  Node<"float">
>(([cell, neighborCell]) => {
  const isSamePiece = getPiece(cell).equal(getPiece(neighborCell));
  const upperCell = select(cell.y.lessThan(neighborCell.y), cell, neighborCell);
  const centerOffset = getShirtColumn(upperCell).sub(SHIRT_CENTER_COLUMN);
  const isClipColumn = centerOffset.abs().equal(CLIP_OFFSET_COLUMNS);
  const isClipped = upperCell.y.equal(LINE_ROW).and(isClipColumn);
  return float(isSamePiece.or(isClipped));
});
