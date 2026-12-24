import { Capsule, QueryFilterFlags } from "@dimforge/rapier3d";
import { Vector3 } from "three";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";

const CELL_SIZE_IN_METERS = 2.5;
const ARRIVAL_DISTANCE_IN_METERS = 4;
const MAX_CELLS = 1000;
const DESTINATION_PULL = 1.2;
const ELBOW_ROOM_IN_METERS = 1.6;
const TALLEST_OBSTACLE_IN_METERS = 20;
const BODY_WITH_ELBOW_ROOM = new Capsule(
  TALLEST_OBSTACLE_IN_METERS,
  ELBOW_ROOM_IN_METERS,
);
const OBSTACLES = {
  flags: QueryFilterFlags.EXCLUDE_KINEMATIC,
  groups: getCollisionGroups("tarsPath"),
};
const NEIGHBORS = [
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
  column: number;
  row: number;
  position: Vector3;
  metersWalked: number;
  metersLeft: number;
  previous: Cell | null;
};

class TarsPath {
  readonly nextPoint = new Vector3();
  metersToWalk = 0;

  private readonly openCells: Cell[] = [];
  private readonly seenCells = new Set<string>();
  private readonly way = new Vector3();

  get hasArrived() {
    return this.metersToWalk === 0;
  }

  find(start: Vector3, destination: Vector3) {
    let cell = this.findClosestCell(start, destination);
    this.metersToWalk = cell.metersWalked;
    while (cell.previous && !this.isWayFree(start, cell.position))
      cell = cell.previous;
    this.nextPoint.copy(cell.position);
  }

  private findClosestCell(start: Vector3, destination: Vector3) {
    const startCell: Cell = {
      column: Math.round(start.x / CELL_SIZE_IN_METERS),
      row: Math.round(start.z / CELL_SIZE_IN_METERS),
      position: start.clone(),
      metersWalked: 0,
      metersLeft: start.distanceTo(destination),
      previous: null,
    };
    let closestCell = startCell;
    this.openCells.length = 0;
    this.openCells.push(startCell);
    this.seenCells.clear();
    this.seenCells.add(`${startCell.column},${startCell.row}`);

    while (this.openCells.length > 0 && this.seenCells.size < MAX_CELLS) {
      const cell = takeMostPromisingCell(this.openCells);
      if (cell.metersLeft < closestCell.metersLeft) closestCell = cell;
      if (cell.metersLeft < ARRIVAL_DISTANCE_IN_METERS) break;
      this.openNeighbors(cell, destination);
    }
    return closestCell;
  }

  private openNeighbors(cell: Cell, destination: Vector3) {
    for (const [columnStep, rowStep] of NEIGHBORS) {
      const column = cell.column + columnStep;
      const row = cell.row + rowStep;
      const key = `${column},${row}`;
      if (this.seenCells.has(key)) continue;
      this.seenCells.add(key);

      const position = new Vector3(column, 0, row);
      position.multiplyScalar(CELL_SIZE_IN_METERS);
      if (!this.isWayFree(cell.position, position)) continue;
      this.openCells.push({
        column,
        row,
        position,
        metersWalked: cell.metersWalked + position.distanceTo(cell.position),
        metersLeft: position.distanceTo(destination),
        previous: cell,
      });
    }
  }

  private isWayFree(start: Vector3, end: Vector3) {
    this.way.subVectors(end, start);
    return !physics.castShape(BODY_WITH_ELBOW_ROOM, start, this.way, OBSTACLES);
  }
}

const takeMostPromisingCell = (cells: Cell[]) => {
  let bestIndex = 0;
  let shortestTrip = Infinity;
  for (let index = 0; index < cells.length; index++) {
    const { metersWalked, metersLeft } = cells[index];
    const trip = metersWalked + metersLeft * DESTINATION_PULL;
    if (trip >= shortestTrip) continue;
    shortestTrip = trip;
    bestIndex = index;
  }
  const [cell] = cells.splice(bestIndex, 1);
  return cell;
};

export const tarsPath = new TarsPath();
