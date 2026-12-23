import { QueryFilterFlags } from "@dimforge/rapier3d";
import { Vector3 } from "three";
import { assets } from "../../engine/assets/Assets";
import { getCollisionGroups } from "../../engine/physics/colliderTypes";
import { physics } from "../../engine/physics/Physics";
import { getTerrainHeight } from "../terrain/heightfield";

const CELL_SIZE_IN_METERS = 2.5;
const MAX_CELLS = 1000;
const DESTINATION_PULL = 1.2;
const CHEST_HEIGHT_IN_METERS = 1.5;
const ELBOW_ROOM_IN_METERS = 1.6;
const SHORTEST_CHECK_IN_METERS = 1;
const OBSTACLES = {
  flags: QueryFilterFlags.EXCLUDE_KINEMATIC,
  groups: getCollisionGroups("tars"),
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

export class TarsPath {
  readonly nextPoint = new Vector3();
  metersToWalk = 0;

  private readonly openCells: Cell[] = [];
  private readonly seenCells = new Set<string>();
  private readonly checkpoint = new Vector3();
  private readonly chest = new Vector3();

  get hasArrived() {
    return this.metersToWalk === 0;
  }

  find(start: Vector3, destination: Vector3, closeEnoughInMeters: number) {
    let cell = this.findClosestCell(start, destination, closeEnoughInMeters);
    this.metersToWalk = cell.metersWalked;
    while (cell.previous && !this.isWayFree(start, cell.position))
      cell = cell.previous;
    this.nextPoint.copy(cell.position);
  }

  private findClosestCell(
    start: Vector3,
    destination: Vector3,
    closeEnoughInMeters: number,
  ) {
    const { openCells, seenCells } = this;
    const startCell: Cell = {
      column: Math.round(start.x / CELL_SIZE_IN_METERS),
      row: Math.round(start.z / CELL_SIZE_IN_METERS),
      position: start.clone(),
      metersWalked: 0,
      metersLeft: start.distanceTo(destination),
      previous: null,
    };
    let closestCell = startCell;
    openCells.length = 0;
    openCells.push(startCell);
    seenCells.clear();
    seenCells.add(`${startCell.column},${startCell.row}`);

    while (openCells.length > 0 && seenCells.size < MAX_CELLS) {
      const cell = takeMostPromisingCell(openCells);
      if (cell.metersLeft < closestCell.metersLeft) closestCell = cell;
      if (cell.metersLeft < closeEnoughInMeters) break;
      this.openNeighbors(cell, destination);
    }
    return closestCell;
  }

  private openNeighbors(cell: Cell, destination: Vector3) {
    const { openCells, seenCells } = this;
    for (const [columnStep, rowStep] of NEIGHBORS) {
      const column = cell.column + columnStep;
      const row = cell.row + rowStep;
      const key = `${column},${row}`;
      if (seenCells.has(key)) continue;
      seenCells.add(key);

      const position = new Vector3(column, 0, row);
      position.multiplyScalar(CELL_SIZE_IN_METERS);
      if (!this.isWayFree(cell.position, position)) continue;
      openCells.push({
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
    const { checkpoint } = this;
    const distance = start.distanceTo(end);
    let unchecked = distance;
    while (unchecked > SHORTEST_CHECK_IN_METERS) {
      checkpoint.lerpVectors(start, end, unchecked / distance);
      const freeRoom = this.getFreeRoom(checkpoint);
      if (freeRoom <= 0) return false;
      unchecked -= Math.max(freeRoom, SHORTEST_CHECK_IN_METERS);
    }
    return true;
  }

  private getFreeRoom(point: Vector3) {
    const { samples } = assets.resources.heightfield;
    const groundHeight = getTerrainHeight(point, samples);
    this.chest.copy(point).setY(groundHeight + CHEST_HEIGHT_IN_METERS);
    const distance = physics.getDistanceToNearest(this.chest, OBSTACLES);
    return distance - ELBOW_ROOM_IN_METERS;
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
