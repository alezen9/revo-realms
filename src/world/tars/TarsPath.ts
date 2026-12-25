import { Capsule, QueryFilterFlags } from "@dimforge/rapier3d";
import { Vector3 } from "three";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";

const CELL_SIZE_IN_METERS = 2.5;
const MOST_CELLS_TO_SEARCH = 1000;
const DESTINATION_PULL_FACTOR = 1.2;
const LARGEST_ARRIVAL_ERROR_IN_METERS = 0.5;
const CLEARANCE_RADIUS_IN_METERS = 1.6;
const TALLEST_OBSTACLE_IN_METERS = 20;
const CLEARANCE_SHAPE = new Capsule(
  TALLEST_OBSTACLE_IN_METERS,
  CLEARANCE_RADIUS_IN_METERS,
);
const OBSTACLES = {
  flags: QueryFilterFlags.EXCLUDE_KINEMATIC,
  groups: getCollisionGroups("tarsPath"),
};
const NEIGHBOR_STEPS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

type Cell = {
  gridX: number;
  gridZ: number;
  position: Vector3;
  metersWalked: number;
  metersLeft: number;
  previous: Cell | null;
};

class TarsPath {
  readonly nextPoint = new Vector3();
  metersToWalk = 0;

  private readonly openCells: Cell[] = [];
  private readonly seenCellKeys = new Set<string>();
  private readonly startToEnd = new Vector3();

  get hasArrived() {
    return this.metersToWalk < LARGEST_ARRIVAL_ERROR_IN_METERS;
  }

  findPath(
    start: Vector3,
    destination: Vector3,
    arrivalDistanceInMeters: number,
  ) {
    this.metersToWalk = start.distanceTo(destination) - arrivalDistanceInMeters;
    this.nextPoint.subVectors(start, destination);
    this.nextPoint.setLength(arrivalDistanceInMeters).add(destination);
    if (this.canWalkStraight(start, this.nextPoint)) return;

    let cell = this.findClosestCell(
      start,
      destination,
      arrivalDistanceInMeters,
    );
    this.metersToWalk = cell.metersWalked;
    while (cell.previous && !this.canWalkStraight(start, cell.position))
      cell = cell.previous;
    this.nextPoint.copy(cell.position);
  }

  private findClosestCell(
    start: Vector3,
    destination: Vector3,
    arrivalDistanceInMeters: number,
  ) {
    const closeEnoughInMeters = Math.max(
      arrivalDistanceInMeters,
      CELL_SIZE_IN_METERS,
    );
    const startCell: Cell = {
      gridX: Math.round(start.x / CELL_SIZE_IN_METERS),
      gridZ: Math.round(start.z / CELL_SIZE_IN_METERS),
      position: start.clone(),
      metersWalked: 0,
      metersLeft: start.distanceTo(destination),
      previous: null,
    };
    let closestCell = startCell;
    this.openCells.length = 0;
    this.openCells.push(startCell);
    this.seenCellKeys.clear();
    this.seenCellKeys.add(`${startCell.gridX},${startCell.gridZ}`);

    while (
      this.openCells.length > 0 &&
      this.seenCellKeys.size < MOST_CELLS_TO_SEARCH
    ) {
      const cell = takeMostPromisingCell(this.openCells);
      if (cell.metersLeft < closestCell.metersLeft) closestCell = cell;
      if (cell.metersLeft < closeEnoughInMeters) break;
      this.openNeighbors(cell, destination);
    }
    return closestCell;
  }

  private openNeighbors(cell: Cell, destination: Vector3) {
    for (const [stepX, stepZ] of NEIGHBOR_STEPS) {
      const gridX = cell.gridX + stepX;
      const gridZ = cell.gridZ + stepZ;
      const key = `${gridX},${gridZ}`;
      if (this.seenCellKeys.has(key)) continue;
      this.seenCellKeys.add(key);

      const position = new Vector3(gridX, 0, gridZ);
      position.multiplyScalar(CELL_SIZE_IN_METERS);
      if (!this.canWalkStraight(cell.position, position)) continue;
      this.openCells.push({
        gridX,
        gridZ,
        position,
        metersWalked: cell.metersWalked + position.distanceTo(cell.position),
        metersLeft: position.distanceTo(destination),
        previous: cell,
      });
    }
  }

  private canWalkStraight(start: Vector3, end: Vector3) {
    this.startToEnd.subVectors(end, start);
    return !physics.castShape(
      CLEARANCE_SHAPE,
      start,
      this.startToEnd,
      OBSTACLES,
    );
  }
}

const takeMostPromisingCell = (cells: Cell[]) => {
  let bestIndex = 0;
  let shortestTrip = Infinity;
  for (let index = 0; index < cells.length; index++) {
    const { metersWalked, metersLeft } = cells[index];
    const trip = metersWalked + metersLeft * DESTINATION_PULL_FACTOR;
    if (trip >= shortestTrip) continue;
    shortestTrip = trip;
    bestIndex = index;
  }
  const [cell] = cells.splice(bestIndex, 1);
  return cell;
};

export const tarsPath = new TarsPath();
