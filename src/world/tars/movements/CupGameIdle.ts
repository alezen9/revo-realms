import { MathUtils } from "three";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { lerp, randFloat, randInt, smoothstep } = MathUtils;

const HOME_PLACES = [0, 1, 2, 3];

class CupGameIdle {
  isPlaying = false;
  private seconds = 0;
  private secondsPerSwap = 0;
  private stepAsideInMeters = 0;
  private places = [HOME_PLACES];

  start() {
    this.isPlaying = true;
    this.seconds = 0;
    this.secondsPerSwap = randFloat(0.5, 0.75);
    this.stepAsideInMeters = randFloat(0.7, 0.85);
    this.places = [HOME_PLACES];
    this.shuffleColumns();
    this.bringColumnsHome();
  }

  stop() {
    this.isPlaying = false;
  }

  update() {
    this.seconds += FIXED_DELTA;
    const swaps = this.seconds / this.secondsPerSwap;
    const swap = Math.floor(swaps);
    if (swap === this.places.length - 1) return this.stop();

    const progress = swaps - swap;
    const stepOut = smoothstep(progress, 0, 0.3);
    const across = smoothstep(progress, 0.25, 0.6);
    const stepIn = smoothstep(progress, 0.7, 1);

    for (let index = 0; index < tarsBody.columns.length; index++) {
      const { shift, sideOffset } = tarsBody.columns[index];
      const from = tarsBody.columns[this.places[swap][index]].sideOffset;
      const to = tarsBody.columns[this.places[swap + 1][index]].sideOffset;
      const side = Math.sign(to - from);
      shift.x = lerp(from, to, across) - sideOffset;
      shift.z = side * (stepOut - stepIn) * this.stepAsideInMeters;
    }
  }

  private shuffleColumns() {
    const swaps = randInt(3, 4);
    for (let swap = 0; swap < swaps; swap++) {
      const column = randInt(0, 3);
      const otherColumn = (column + randInt(1, 3)) % HOME_PLACES.length;
      this.addSwap(column, otherColumn);
    }
  }

  private bringColumnsHome() {
    for (const column of HOME_PLACES) {
      const lastPlaces = this.places[this.places.length - 1];
      const columnInPlace = lastPlaces.indexOf(column);
      if (columnInPlace !== column) this.addSwap(column, columnInPlace);
    }
  }

  private addSwap(column: number, otherColumn: number) {
    const nextPlaces = [...this.places[this.places.length - 1]];
    const place = nextPlaces[column];
    nextPlaces[column] = nextPlaces[otherColumn];
    nextPlaces[otherColumn] = place;
    this.places.push(nextPlaces);
  }
}

export const cupGameIdle = new CupGameIdle();
