import { Vector3 } from "three";
import {
  exp,
  float,
  floor,
  Fn,
  If,
  instancedArray,
  instanceIndex,
  invocationLocalIndex,
  Loop,
  mix,
  step,
  storageBarrier,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, StorageBufferNode } from "three/webgpu";
import { uGameTimeInSeconds } from "../../../engine/time/gameTime";
import { assets } from "../../../engine/assets/Assets";
import { weatherSystem } from "../../weather/WeatherSystem";

export const SEGMENTS_X = 24;
export const SEGMENTS_Y = 16;
export const POINTS_X = SEGMENTS_X + 1;
export const COUNT = POINTS_X * (SEGMENTS_Y + 1);
export const TETHER_SLACK = 1.02;
export const STEP_SECONDS = 1 / 480;
const MAX_SPEED_IN_METERS_PER_SECOND = 18;
const BEND_WEIGHT = 0.35;
const WORKGROUP_SIZE = 256;
const PARTICLES_PER_INVOCATION = Math.ceil(COUNT / WORKGROUP_SIZE);
const EPSILON = 1e-5;
const GUST_TRAVEL_ACROSS_WIDTH = 0.3;
const GUST_BAND_HEIGHT = 0.21;
const GUST_BAND_OFFSET = 0.37;
const NEIGHBORS = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 1],
  [-1, 1, 1],
  [1, -1, 1],
  [-1, -1, 1],
  [2, 0, BEND_WEIGHT],
  [-2, 0, BEND_WEIGHT],
  [0, 2, BEND_WEIGHT],
  [0, -2, BEND_WEIGHT],
];
const OWNED_SLOTS = {
  start: 0,
  end: PARTICLES_PER_INVOCATION,
  type: "uint",
} as const;

export const uniforms = {
  uStepCount: uniform(0, "uint"),
  uDamping: uniform(2),
  uGravity: uniform(9.81),
  uStaffAxis: uniform(new Vector3(0, 1, 0)),
  uFlagWidth: uniform(1),
  uFlagHeight: uniform(1),
  uAttachTop: uniform(1),
  uPlayerLocalPosition: uniform(new Vector3(0, -100, 0)),
  uPlayerRadius: uniform(0.5),
  uCollisionPadding: uniform(0.2),
  uWindStrength: uniform(0.15),
  uWindSpeed: uniform(6),
  uDrag: uniform(3),
  uLift: uniform(1.5),
  uGustStrength: uniform(0.5),
  uGustSpeed: uniform(0.1),
  uDiffuseScale: uniform(5),
  uEmissive: uniform(3),
};

const cellWidth = uniforms.uFlagWidth.div(SEGMENTS_X);
const cellHeight = uniforms.uFlagHeight.div(SEGMENTS_Y);

type ParticleBuffer = StorageBufferNode<"vec4">;

export class Expedition33FlagCompute {
  readonly name = "Expedition33";
  isActive = true;
  readonly initNodes;
  readonly updateNodes;
  // x -> position x
  // y -> position y
  // z -> position z
  // w -> unused
  readonly data1 = instancedArray(COUNT, "vec4");
  // x -> previous position x
  // y -> previous position y
  // z -> previous position z
  // w -> unused
  private readonly data2 = instancedArray(COUNT, "vec4");
  // x -> predicted position x
  // y -> predicted position y
  // z -> predicted position z
  // w -> unused
  private readonly data3 = instancedArray(COUNT, "vec4");

  constructor() {
    const workgroup = [WORKGROUP_SIZE];
    this.initNodes = [this.initParticles().compute(COUNT, workgroup)];
    this.updateNodes = [
      this.simulateSteps().compute(WORKGROUP_SIZE, workgroup),
    ];
  }

  private initParticles = Fn(() => {
    const coordinates = getGridCoordinates(instanceIndex);
    const windDirection = vec3(
      weatherSystem.uWindDirectionXZ.x,
      0,
      weatherSystem.uWindDirectionXZ.y,
    );
    const distanceFromStaff = coordinates.z.mul(uniforms.uFlagWidth);
    const restOffset = windDirection.mul(distanceFromStaff);
    const restPosition = getStaffAnchor(coordinates.w).add(restOffset);
    this.data1.element(instanceIndex).assign(vec4(restPosition, 0));
    this.data2.element(instanceIndex).assign(vec4(restPosition, 0));
  });

  private simulateSteps = Fn(() => {
    Loop({ start: 0, end: uniforms.uStepCount, type: "uint" }, () => {
      Loop(OWNED_SLOTS, ({ i: slot }) => {
        const index = getOwnedParticleIndex(slot);
        If(index.lessThan(COUNT), () => {
          this.integrateVerlet(index);
        });
      });
      storageBarrier();

      Loop(OWNED_SLOTS, ({ i: slot }) => {
        const index = getOwnedParticleIndex(slot);
        If(index.lessThan(COUNT), () => {
          solveConstraintsJacobi(this.data3, this.data1, index);
        });
      });
      storageBarrier();
    });
  });

  private integrateVerlet = Fn<[index: Node<"uint">], void>(([index]) => {
    const coordinates = getGridCoordinates(index);
    const position = this.data1.element(index).xyz.toVar();
    const previous = this.data2.element(index).xyz;

    const damping = exp(uniforms.uDamping.mul(-STEP_SECONDS));
    const displacement = position.sub(previous).mul(damping).toVar();
    const displacementLength = displacement.length().max(EPSILON);
    const maxDisplacement = displacementLength.min(
      MAX_SPEED_IN_METERS_PER_SECOND * STEP_SECONDS,
    );
    displacement.mulAssign(maxDisplacement.div(displacementLength));

    const gravity = vec3(0, uniforms.uGravity.negate(), 0);
    const velocity = displacement.div(STEP_SECONDS);
    const windAcceleration = getWindAcceleration(
      this.data1,
      index,
      coordinates,
      velocity,
    );
    const acceleration = gravity.add(windAcceleration);
    const predicted = position
      .add(displacement)
      .add(acceleration.mul(STEP_SECONDS * STEP_SECONDS));

    const isPinned = step(coordinates.x, 0.5);
    const anchor = getStaffAnchor(coordinates.w);
    this.data2.element(index).assign(vec4(mix(position, anchor, isPinned), 0));
    this.data3.element(index).assign(vec4(mix(predicted, anchor, isPinned), 0));
  }, "void");
}

const getOwnedParticleIndex = Fn<[slot: Node<"uint">], Node<"uint">>(([slot]) =>
  invocationLocalIndex.add(slot.mul(WORKGROUP_SIZE)),
);

// x -> column, y -> row, z -> widthRatio (0 staff, 1 free edge),
// w -> heightRatio (0 top, 1 bottom)
const getGridCoordinates = Fn<[index: Node<"uint">], Node<"vec4">>(
  ([index]) => {
    const row = floor(float(index).div(POINTS_X));
    const column = float(index).mod(POINTS_X);
    const widthRatio = column.div(SEGMENTS_X);
    const heightRatio = row.div(SEGMENTS_Y);
    return vec4(column, row, widthRatio, heightRatio);
  },
);

const getParticleIndex = Fn<
  [column: Node<"float">, row: Node<"float">],
  Node<"uint">
>(([column, row]) => {
  const clampedRow = row.clamp(0, SEGMENTS_Y);
  const clampedColumn = column.clamp(0, SEGMENTS_X);
  return clampedRow.mul(POINTS_X).add(clampedColumn).toUint();
});

export const getParticleNormal = Fn<
  [positions: ParticleBuffer, index: Node<"uint">],
  Node<"vec3">
>(([positions, index]) => {
  const coordinates = getGridCoordinates(index);
  const column = coordinates.x;
  const row = coordinates.y;
  const left = positions.element(getParticleIndex(column.sub(1), row)).xyz;
  const right = positions.element(getParticleIndex(column.add(1), row)).xyz;
  const up = positions.element(getParticleIndex(column, row.sub(1))).xyz;
  const down = positions.element(getParticleIndex(column, row.add(1))).xyz;
  const cross = down.sub(up).cross(right.sub(left));
  return cross.div(cross.length().max(EPSILON));
});

export const getParticlePositionAtPlanePosition = Fn<
  [positions: ParticleBuffer, planePosition: Node<"vec3">],
  Node<"vec3">
>(([positions, planePosition]) => {
  const column = planePosition.x.add(0.5).mul(SEGMENTS_X).round();
  const row = float(0.5).sub(planePosition.y).mul(SEGMENTS_Y).round();
  return positions.element(getParticleIndex(column, row)).xyz;
});

const getStaffAnchor = Fn<[heightRatio: Node<"float">], Node<"vec3">>(
  ([heightRatio]) => {
    const heightBelowTop = heightRatio.mul(uniforms.uFlagHeight);
    const distanceAlongStaff = uniforms.uAttachTop.sub(heightBelowTop);
    return uniforms.uStaffAxis.mul(distanceAlongStaff);
  },
);

const getWindAcceleration = Fn<
  [
    positions: ParticleBuffer,
    index: Node<"uint">,
    coordinates: Node<"vec4">,
    velocity: Node<"vec3">,
  ],
  Node<"vec3">
>(([positions, index, coordinates, velocity]) => {
  const widthRatio = coordinates.z;
  const heightRatio = coordinates.w;
  const windDirection = vec3(
    weatherSystem.uWindDirectionXZ.x,
    0,
    weatherSystem.uWindDirectionXZ.y,
  );

  const gustTime = uGameTimeInSeconds.mul(uniforms.uGustSpeed);
  const gustU = gustTime.sub(widthRatio.mul(GUST_TRAVEL_ACROSS_WIDTH));
  const gustV = heightRatio.mul(GUST_BAND_HEIGHT).add(GUST_BAND_OFFSET);
  const gustNoise = texture(assets.resources.noise, vec2(gustU, gustV)).r;
  const calmGust = float(1).sub(uniforms.uGustStrength);
  const strongGust = float(1).add(uniforms.uGustStrength);
  const gustFactor = mix(calmGust, strongGust, gustNoise);
  const baseWind = uniforms.uWindStrength
    .mul(weatherSystem.uLightWindFactor)
    .add(weatherSystem.uStrongWindFactor);
  const windSpeed = baseWind.mul(gustFactor).mul(uniforms.uWindSpeed).max(0);

  const relativeWind = windDirection.mul(windSpeed).sub(velocity);
  const relativeSpeed = relativeWind.length().max(EPSILON);
  const normal = getParticleNormal(positions, index);
  const facing = normal.dot(relativeWind).div(relativeSpeed);

  const dragStrength = facing.abs().mul(relativeSpeed).mul(uniforms.uDrag);
  const drag = relativeWind.mul(dragStrength);
  const windAlongNormal = relativeWind.mul(facing.div(relativeSpeed));
  const acrossWind = normal.sub(windAlongNormal);
  const relativeSpeedSquared = relativeSpeed.mul(relativeSpeed);
  const liftStrength = facing.mul(relativeSpeedSquared).mul(uniforms.uLift);
  const lift = acrossWind.mul(liftStrength);
  return drag.add(lift);
});

const clampToTether = Fn<
  [position: Node<"vec3">, anchor: Node<"vec3">, widthRatio: Node<"float">],
  Node<"vec3">
>(([position, anchor, widthRatio]) => {
  const fromAnchor = position.sub(anchor);
  const anchorDistance = fromAnchor.length().max(EPSILON);
  const reach = widthRatio.mul(uniforms.uFlagWidth.mul(TETHER_SLACK));
  const clampedDistance = anchorDistance.min(reach);
  const reachScale = clampedDistance.div(anchorDistance);
  return anchor.add(fromAnchor.mul(reachScale));
});

const pushOutOfPlayer = Fn<[position: Node<"vec3">], Node<"vec3">>(
  ([position]) => {
    const fromPlayer = position.sub(uniforms.uPlayerLocalPosition);
    const distance = fromPlayer.length().max(EPSILON);
    const safeRadius = uniforms.uPlayerRadius.add(uniforms.uCollisionPadding);
    const safeDistance = distance.max(safeRadius);
    const pushScale = safeDistance.div(distance);
    return uniforms.uPlayerLocalPosition.add(fromPlayer.mul(pushScale));
  },
);

// xyz -> weighted pull toward the rest length, w -> applied weight
const pullTowardRest = Fn<
  [
    predictedPositions: ParticleBuffer,
    predicted: Node<"vec3">,
    coordinates: Node<"vec4">,
    offsetX: Node<"float">,
    offsetY: Node<"float">,
    restLength: Node<"float">,
    weight: Node<"float">,
  ],
  Node<"vec4">
>(
  ([
    predictedPositions,
    predicted,
    coordinates,
    offsetX,
    offsetY,
    restLength,
    weight,
  ]) => {
    const neighborColumn = coordinates.x.add(offsetX);
    const neighborRow = coordinates.y.add(offsetY);
    const isInsideLeftEdge = step(-0.5, neighborColumn);
    const isInsideRightEdge = step(neighborColumn, SEGMENTS_X + 0.5);
    const isInsideTopEdge = step(-0.5, neighborRow);
    const isInsideBottomEdge = step(neighborRow, SEGMENTS_Y + 0.5);
    const isInsideColumns = isInsideLeftEdge.mul(isInsideRightEdge);
    const isInsideRows = isInsideTopEdge.mul(isInsideBottomEdge);
    const appliedWeight = isInsideColumns.mul(isInsideRows).mul(weight);

    const isNeighborPinned = step(neighborColumn, 0.5);
    const correctionShare = isNeighborPinned.mul(0.5).add(0.5);

    const neighborIndex = getParticleIndex(neighborColumn, neighborRow);
    const neighbor = predictedPositions.element(neighborIndex).xyz;
    const toNeighbor = predicted.sub(neighbor);
    const distance = toNeighbor.length().max(EPSILON);
    const stretchRatio = restLength.sub(distance).div(distance);
    const pull = toNeighbor.mul(stretchRatio.mul(correctionShare));
    return vec4(pull.mul(appliedWeight), appliedWeight);
  },
);

const solveConstraintsJacobi = Fn<
  [
    predictedPositions: ParticleBuffer,
    positions: ParticleBuffer,
    index: Node<"uint">,
  ],
  void
>(([predictedPositions, positions, index]) => {
  const coordinates = getGridCoordinates(index);
  const predicted = predictedPositions.element(index).xyz;

  const total = vec4(0).toVar();
  for (const [offsetX, offsetY, weight] of NEIGHBORS) {
    const restOffset = vec2(cellWidth.mul(offsetX), cellHeight.mul(offsetY));
    const pull = pullTowardRest(
      predictedPositions,
      predicted,
      coordinates,
      offsetX,
      offsetY,
      restOffset.length(),
      weight,
    );
    total.addAssign(pull);
  }
  const corrected = predicted.add(total.xyz.div(total.w.max(1)));

  const anchor = getStaffAnchor(coordinates.w);
  const tethered = clampToTether(corrected, anchor, coordinates.z);
  const collided = pushOutOfPlayer(tethered);

  const isPinned = step(coordinates.x, 0.5);
  positions.element(index).assign(vec4(mix(collided, anchor, isPinned), 0));
}, "void");
