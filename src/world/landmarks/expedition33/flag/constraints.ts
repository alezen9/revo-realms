import { Fn, mix, step, vec2, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { config, uniforms } from "./expedition33FlagConfig";
import {
  getGridCoordinates,
  getParticleIndex,
  type ParticleBuffer,
} from "./data";

const { BEND_WEIGHT, SEGMENTS_X, SEGMENTS_Y, TETHER_SLACK } = config;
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
const cellWidth = uniforms.uFlagWidth.div(SEGMENTS_X);
const cellHeight = uniforms.uFlagHeight.div(SEGMENTS_Y);
const EPSILON = 1e-5;

export const getStaffAnchor = Fn<[heightRatio: Node<"float">], Node<"vec3">>(
  ([heightRatio]) => {
    const distanceAlongStaff = uniforms.uAttachTop.sub(
      heightRatio.mul(uniforms.uFlagHeight),
    );
    return uniforms.uStaffAxis.mul(distanceAlongStaff);
  },
);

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
    const isInsideGrid = isInsideLeftEdge
      .mul(isInsideRightEdge)
      .mul(isInsideTopEdge)
      .mul(isInsideBottomEdge);
    const appliedWeight = isInsideGrid.mul(weight);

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

export const solveConstraintsJacobi = Fn<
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
    const restLength = vec2(
      cellWidth.mul(offsetX),
      cellHeight.mul(offsetY),
    ).length();
    total.addAssign(
      pullTowardRest(
        predictedPositions,
        predicted,
        coordinates,
        offsetX,
        offsetY,
        restLength,
        weight,
      ),
    );
  }
  const corrected = predicted.add(total.xyz.div(total.w.max(1)));

  const anchor = getStaffAnchor(coordinates.w);
  const tethered = clampToTether(corrected, anchor, coordinates.z);
  const collided = pushOutOfPlayer(tethered);

  const isPinned = step(coordinates.x, 0.5);
  positions.element(index).assign(vec4(mix(collided, anchor, isPinned), 0));
}, "void");
