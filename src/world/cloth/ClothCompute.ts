import { Sphere, type Box3, type BufferGeometry, type Vector3 } from "three";
import {
  all,
  array,
  exp,
  float,
  Fn,
  instancedArray,
  instanceIndex,
  Loop,
  mix,
  step,
  texture,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { ComputeNode, Node } from "three/webgpu";
import { ClothObstacles } from "./ClothObstacles";
import { weatherSystem } from "../weather/WeatherSystem";
import { sampleTerrainHeight } from "../terrain/heightfield";
import {
  uGameDeltaTimeInSeconds,
  uGameTimeInSeconds,
} from "../../engine/time/gameTime";
import { assets } from "../../engine/assets/Assets";

const STEP_SECONDS = 1 / 480;
const MAX_STEPS_PER_FRAME = 16;
const MAX_SPEED_IN_METERS_PER_SECOND = 18;
const PULL_STRENGTH = 1.7;
export const TETHER_SLACK_FACTOR = 1.02;
const LIFT_PER_DRAG = 0.5;
const GUST_TRAVEL_ACROSS_WIDTH = 0.3;
const GUST_BAND_HEIGHT = 0.21;
const GUST_BAND_OFFSET = 0.37;
const EPSILON = 1e-5;

const cellsNextToIt = array([
  vec2(1, 0),
  vec2(-1, 0),
  vec2(0, 1),
  vec2(0, -1),
  vec2(1, 1),
  vec2(-1, 1),
  vec2(1, -1),
  vec2(-1, -1),
]);
const cellsAcrossTheFold = array([
  vec2(1, 0),
  vec2(-1, 0),
  vec2(0, 1),
  vec2(0, -1),
]);

type ClothConfig = {
  name: string;
  columns: number;
  rows: number;
  foldFactor: number;
  foldReachInCells: number;
  gravityInMetersPerSecondSquared: number;
  dragFactor: number;
  paddingInMeters: number;
  origin: Vector3;
  reach: Box3;
  getFlatPosition: (cell: Node<"vec2">) => Node<"vec2">;
  getStartPosition: (cell: Node<"vec2">) => Node<"vec3">;
  getFreeAxes: (cell: Node<"vec2">) => Node<"vec3">;
  getAnchorCell: (cell: Node<"vec2">) => Node<"vec2">;
  getLinkFactor: (
    cell: Node<"vec2">,
    neighborCell: Node<"vec2">,
  ) => Node<"float">;
};

export class ClothCompute {
  readonly name;
  isActive = true;
  readonly initNodes;
  readonly updateNodes: ComputeNode[];
  readonly pointCount;
  readonly obstacles;
  // x -> position x
  // y -> position y
  // z -> position z
  // w -> unused
  readonly data1;
  // x -> previous position x
  // y -> previous position y
  // z -> previous position z
  // w -> unused
  private readonly data2;
  // x -> predicted position x
  // y -> predicted position y
  // z -> predicted position z
  // w -> unused
  private readonly data3;
  readonly uGravity;
  readonly uDrag;
  readonly uDamping = uniform(2);
  readonly uWindStrength = uniform(0.15);
  readonly uWindSpeed = uniform(6);
  readonly uGustStrength = uniform(0.5);
  readonly uGustSpeed = uniform(0.1);
  readonly lastCell;
  private readonly moveNode: ComputeNode;
  private readonly holdNode: ComputeNode;
  private pendingSeconds = 0;

  constructor(private readonly config: ClothConfig) {
    const { name, columns, rows } = config;
    this.name = name;
    this.pointCount = (columns + 1) * (rows + 1);
    this.data1 = instancedArray(this.pointCount, "vec4");
    this.data2 = instancedArray(this.pointCount, "vec4");
    this.data3 = instancedArray(this.pointCount, "vec4");
    this.lastCell = vec2(columns, rows);
    this.uGravity = uniform(config.gravityInMetersPerSecondSquared);
    this.uDrag = uniform(config.dragFactor);
    this.obstacles = new ClothObstacles(config.origin, config.reach);
    this.obstacles.uPaddingInMeters.value = config.paddingInMeters;

    this.moveNode = this.move().compute(this.pointCount);
    this.holdNode = this.hold().compute(this.pointCount);
    this.initNodes = [this.initPoints().compute(this.pointCount)];
    this.updateNodes = [this.moveNode, this.holdNode];
  }

  setBounds(geometry: BufferGeometry) {
    const { reach } = this.config;
    geometry.boundingBox = reach;
    geometry.boundingSphere = reach.getBoundingSphere(new Sphere());
  }

  update() {
    this.pendingSeconds += uGameDeltaTimeInSeconds.value;
    const dueSteps = Math.floor(this.pendingSeconds / STEP_SECONDS);
    this.pendingSeconds -= dueSteps * STEP_SECONDS;
    const stepCount = Math.min(dueSteps, MAX_STEPS_PER_FRAME);
    this.updateNodes.length = 0;
    for (let index = 0; index < stepCount; index++)
      this.updateNodes.push(this.moveNode, this.holdNode);
    this.obstacles.update();
  }

  private initPoints = Fn(() => {
    const cell = this.getCell(instanceIndex);
    const position = vec4(this.config.getStartPosition(cell), 0);
    this.data1.element(instanceIndex).assign(position);
    this.data2.element(instanceIndex).assign(position);
  });

  private move = Fn(() => {
    const cell = this.getCell(instanceIndex).toVar();
    const position = this.data1.element(instanceIndex).xyz.toVar();
    const previous = this.data2.element(instanceIndex).xyz;

    const damping = exp(this.uDamping.mul(-STEP_SECONDS));
    const displacement = position.sub(previous).mul(damping).toVar();
    const displacementLength = displacement.length().max(EPSILON);
    const maxDisplacement = displacementLength.min(
      MAX_SPEED_IN_METERS_PER_SECOND * STEP_SECONDS,
    );
    displacement.mulAssign(maxDisplacement.div(displacementLength));

    const velocity = displacement.div(STEP_SECONDS);
    const gravity = vec3(0, this.uGravity.negate(), 0);
    const acceleration = gravity.add(this.getWindAcceleration(cell, velocity));
    const predicted = position
      .add(displacement)
      .add(acceleration.mul(STEP_SECONDS * STEP_SECONDS));

    const freeAxes = this.config.getFreeAxes(cell);
    this.data2.element(instanceIndex).assign(vec4(position, 0));
    this.data3
      .element(instanceIndex)
      .assign(vec4(mix(position, predicted, freeAxes), 0));
  });

  private hold = Fn(() => {
    const cell = this.getCell(instanceIndex).toVar();
    const previous = this.data2.element(instanceIndex).xyz;
    const predicted = this.data3.element(instanceIndex).xyz.toVar();

    const pulls = vec4(0).toVar();
    Loop(cellsNextToIt.count, ({ i }) => {
      const offset = cellsNextToIt.element(i);
      pulls.addAssign(this.getPull(cell, predicted, offset, float(1)));
    });
    Loop(cellsAcrossTheFold.count, ({ i }) => {
      const { foldFactor, foldReachInCells } = this.config;
      const offset = cellsAcrossTheFold.element(i).mul(foldReachInCells);
      pulls.addAssign(this.getPull(cell, predicted, offset, float(foldFactor)));
    });
    const averagePull = pulls.xyz.div(pulls.w);
    const pulled = predicted.add(averagePull.mul(PULL_STRENGTH));

    const position = this.clampToTether(cell, pulled).toVar();
    const isTouching = float(0).toVar();
    const { uCount } = this.obstacles;
    Loop({ start: 0, end: uCount, type: "uint" }, ({ i }) => {
      const push = this.obstacles.getPush(position, i).toVar();
      position.addAssign(push.xyz);
      isTouching.assign(isTouching.max(push.w));
    });
    const groundHeight = this.getGroundHeight(position);
    isTouching.assign(isTouching.max(step(position.y, groundHeight)));
    position.y.assign(position.y.max(groundHeight));

    const freeAxes = this.config.getFreeAxes(cell);
    const held = mix(predicted, position, freeAxes);
    this.data1.element(instanceIndex).assign(vec4(held, 0));
    this.data2
      .element(instanceIndex)
      .assign(vec4(mix(previous, held, isTouching), 0));
  });

  getCell = Fn<[index: Node<"uint">], Node<"vec2">>(([index]) => {
    const pointsPerRow = uint(this.config.columns + 1);
    return vec2(index.mod(pointsPerRow), index.div(pointsPerRow));
  });

  getPoint = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
    const index = this.getIndex(cell);
    return this.data1.element(index).xyz;
  });

  private getLinkedPoint = Fn<
    [cell: Node<"vec2">, neighborCell: Node<"vec2">],
    Node<"vec3">
  >(([cell, neighborCell]) => {
    const linkFactor = this.config.getLinkFactor(cell, neighborCell);
    return mix(this.getPoint(cell), this.getPoint(neighborCell), linkFactor);
  });

  private getIndex = Fn<[cell: Node<"vec2">], Node<"uint">>(([cell]) => {
    const insideCell = cell.clamp(vec2(0), this.lastCell);
    const pointsPerRow = this.config.columns + 1;
    return insideCell.y.mul(pointsPerRow).add(insideCell.x).toUint();
  });

  private getRestDistance = Fn<
    [cell: Node<"vec2">, otherCell: Node<"vec2">],
    Node<"float">
  >(([cell, otherCell]) => {
    const { getFlatPosition } = this.config;
    return getFlatPosition(cell).distance(getFlatPosition(otherCell));
  });

  private getAcross = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
    const left = this.getLinkedPoint(cell, cell.sub(vec2(1, 0)));
    const right = this.getLinkedPoint(cell, cell.add(vec2(1, 0)));
    return right.sub(left);
  });

  private getDown = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
    const up = this.getLinkedPoint(cell, cell.sub(vec2(0, 1)));
    const down = this.getLinkedPoint(cell, cell.add(vec2(0, 1)));
    return down.sub(up);
  });

  getNormal = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
    const normal = this.getDown(cell).cross(this.getAcross(cell));
    return normal.div(normal.length().max(EPSILON));
  });

  getTangent = Fn<[cell: Node<"vec2">], Node<"vec3">>(([cell]) => {
    const across = this.getAcross(cell);
    return across.div(across.length().max(EPSILON));
  });

  private getGroundHeight = Fn<[position: Node<"vec3">], Node<"float">>(
    ([position]) => {
      const { origin } = this.config;
      const positionWorldXZ = position.xz.add(vec2(origin.x, origin.z));
      const terrainHeight = sampleTerrainHeight(positionWorldXZ).sub(origin.y);
      return terrainHeight.add(this.obstacles.uPaddingInMeters);
    },
  );

  private getWindAcceleration = Fn<
    [cell: Node<"vec2">, velocity: Node<"vec3">],
    Node<"vec3">
  >(([cell, velocity]) => {
    const ratio = cell.div(this.lastCell);
    const { uWindDirectionXZ, uLightWindFactor, uStrongWindFactor } =
      weatherSystem;
    const windDirection = vec3(uWindDirectionXZ.x, 0, uWindDirectionXZ.y);

    const gustTime = uGameTimeInSeconds.mul(this.uGustSpeed);
    const gustU = gustTime.sub(ratio.x.mul(GUST_TRAVEL_ACROSS_WIDTH));
    const gustV = ratio.y.mul(GUST_BAND_HEIGHT).add(GUST_BAND_OFFSET);
    const gustNoise = texture(assets.resources.noise, vec2(gustU, gustV)).r;
    const calmGust = float(1).sub(this.uGustStrength);
    const strongGust = float(1).add(this.uGustStrength);
    const gustFactor = mix(calmGust, strongGust, gustNoise);
    const baseWind = this.uWindStrength
      .mul(uLightWindFactor)
      .add(uStrongWindFactor);
    const windSpeed = baseWind.mul(gustFactor).mul(this.uWindSpeed);

    const relativeWind = windDirection.mul(windSpeed).sub(velocity).toVar();
    const relativeSpeed = relativeWind.length().max(EPSILON).toVar();
    const relativeDirection = relativeWind.div(relativeSpeed).toVar();
    const normal = this.getNormal(cell).toVar();
    const facing = normal.dot(relativeDirection).toVar();

    const acrossWind = normal.sub(relativeDirection.mul(facing));
    const drag = relativeDirection.mul(facing.abs());
    const lift = acrossWind.mul(facing).mul(LIFT_PER_DRAG);
    const relativeSpeedSquared = relativeSpeed.mul(relativeSpeed);
    return drag.add(lift).mul(relativeSpeedSquared).mul(this.uDrag);
  });

  private clampToTether = Fn<
    [cell: Node<"vec2">, position: Node<"vec3">],
    Node<"vec3">
  >(([cell, position]) => {
    const anchorCell = this.config.getAnchorCell(cell);
    const anchor = this.data3.element(this.getIndex(anchorCell)).xyz.toVar();
    const fromAnchor = position.sub(anchor).toVar();
    const anchorDistance = fromAnchor.length().max(EPSILON);
    const restDistance = this.getRestDistance(cell, anchorCell);
    const maxDistance = restDistance.mul(TETHER_SLACK_FACTOR);
    const distanceRatio = maxDistance.div(anchorDistance).min(1);
    return anchor.add(fromAnchor.mul(distanceRatio));
  });

  // xyz -> weighted pull toward the rest length
  // w -> applied weight
  private getPull = Fn<
    [
      cell: Node<"vec2">,
      predicted: Node<"vec3">,
      offset: Node<"vec2">,
      weight: Node<"float">,
    ],
    Node<"vec4">
  >(([cell, predicted, offset, weight]) => {
    const neighborCell = cell.add(offset).toVar();
    const insideCell = neighborCell.clamp(vec2(0), this.lastCell);
    const isInside = float(all(neighborCell.equal(insideCell)));
    const linkFactor = this.config.getLinkFactor(cell, neighborCell);
    const appliedWeight = isInside.mul(linkFactor).mul(weight);

    const neighborFreeAxes = this.config.getFreeAxes(neighborCell);
    const correctionShare = vec3(1).sub(neighborFreeAxes.mul(0.5));

    const neighbor = this.data3.element(this.getIndex(neighborCell)).xyz;
    const fromNeighbor = predicted.sub(neighbor).toVar();
    const distance = fromNeighbor.length().max(EPSILON).toVar();
    const restDistance = this.getRestDistance(cell, neighborCell);
    const stretchRatio = restDistance.div(distance).sub(1);
    const pull = fromNeighbor.mul(stretchRatio).mul(correctionShare);
    return vec4(pull.mul(appliedWeight), appliedWeight);
  });
}

export const getPlaneCell = Fn<
  [planePosition: Node<"vec3">, cellCount: Node<"vec2">],
  Node<"vec2">
>(([planePosition, cellCount]) => {
  const { x, y } = planePosition;
  const ratio = vec2(x.add(0.5), float(0.5).sub(y));
  return ratio.mul(cellCount).round();
});
