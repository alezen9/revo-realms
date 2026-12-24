import { MathUtils } from "three";
import { FIXED_DELTA_IN_SECONDS } from "../../../engine/time/FixedStep";
import { tarsBody } from "../TarsBody";

const { lerp, randFloat, randInt, smoothstep } = MathUtils;

const HOME_ORDER = [0, 1, 2, 3];

class CupGameIdle {
  isPlaying = false;
  private seconds = 0;
  private secondsPerSwap = 0;
  private stepAsideInMeters = 0;
  private columnOrders = [HOME_ORDER];

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsPerSwap = randFloat(0.5, 0.75);
    this.stepAsideInMeters = randFloat(0.7, 0.85);
    this.columnOrders = [HOME_ORDER];
    this.shuffleColumns();
    this.bringColumnsHome();
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += FIXED_DELTA_IN_SECONDS;
    const swapsDone = this.seconds / this.secondsPerSwap;
    const swapIndex = Math.floor(swapsDone);
    if (swapIndex === this.columnOrders.length - 1) return this.stop();

    const swapProgress = swapsDone - swapIndex;
    const stepOutFactor = smoothstep(swapProgress, 0, 0.3);
    const moveAcrossFactor = smoothstep(swapProgress, 0.25, 0.6);
    const stepInFactor = smoothstep(swapProgress, 0.7, 1);
    const asideFactor = stepOutFactor - stepInFactor;

    const order = this.columnOrders[swapIndex];
    const nextOrder = this.columnOrders[swapIndex + 1];
    for (let index = 0; index < tarsBody.columns.length; index++) {
      const { shift, sideOffsetInMeters } = tarsBody.columns[index];
      const from = tarsBody.columns[order[index]].sideOffsetInMeters;
      const to = tarsBody.columns[nextOrder[index]].sideOffsetInMeters;
      const direction = Math.sign(to - from);
      shift.x = lerp(from, to, moveAcrossFactor) - sideOffsetInMeters;
      shift.z = direction * asideFactor * this.stepAsideInMeters;
    }
  }

  private shuffleColumns() {
    const swaps = randInt(3, 4);
    for (let swap = 0; swap < swaps; swap++) {
      const column = randInt(0, 3);
      const otherColumn = (column + randInt(1, 3)) % HOME_ORDER.length;
      this.addSwap(column, otherColumn);
    }
  }

  private bringColumnsHome() {
    for (const column of HOME_ORDER) {
      const lastOrder = this.columnOrders[this.columnOrders.length - 1];
      const columnInItsPlace = lastOrder.indexOf(column);
      if (columnInItsPlace !== column) this.addSwap(column, columnInItsPlace);
    }
  }

  private addSwap(column: number, otherColumn: number) {
    const lastOrder = this.columnOrders[this.columnOrders.length - 1];
    const nextOrder = [...lastOrder];
    nextOrder[column] = lastOrder[otherColumn];
    nextOrder[otherColumn] = lastOrder[column];
    this.columnOrders.push(nextOrder);
  }
}

export const cupGameIdle = new CupGameIdle();
