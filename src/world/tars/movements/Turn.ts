import { MathUtils } from "three";
import type { DebugFolder } from "../../../engine/debug/DebugPanel";
import { FIXED_DELTA } from "../../../engine/loop/FixedStep";
import { tarsBody } from "../TarsBody";

const { degToRad, smoothstep } = MathUtils;

const COLUMN_SIDES = [1, 1, -1, -1];
const SECONDS_PER_STEP = 0.625;
const LARGEST_STEP_IN_RADIANS = degToRad(65);

const config = { swingAngle: degToRad(20) };

class Turn {
  isPlaying = false;
  private progress = 0;
  private radians = 0;
  private standingSide = 1;

  start() {
    const steps = Math.abs(tarsBody.radiansToTarget) / LARGEST_STEP_IN_RADIANS;
    this.radians = tarsBody.radiansToTarget / Math.ceil(steps);
    this.isPlaying = true;
    this.progress = 0;
    this.standingSide *= -1;
  }

  update() {
    const turnedBefore = smoothstep(this.progress, 0, 1);
    const change = FIXED_DELTA / SECONDS_PER_STEP;
    this.progress = Math.min(this.progress + change, 1);
    this.isPlaying = this.progress < 1 && !tarsBody.isTumbling;

    const turned = smoothstep(this.progress, 0, 1) - turnedBefore;
    const [outer, inner] = tarsBody.columns;
    const footOffset = (outer.sideOffset + inner.sideOffset) / 2;
    tarsBody.turnAroundFoot(
      turned * this.radians,
      footOffset * this.standingSide,
    );

    const lift = Math.sin(this.progress * Math.PI);
    const direction = this.standingSide * Math.sign(this.radians);
    const angle = direction * config.swingAngle * lift ** 2;
    for (let index = 0; index < tarsBody.columns.length; index++) {
      if (COLUMN_SIDES[index] === this.standingSide) continue;
      const column = tarsBody.columns[index];
      column.angle = angle;
      column.shift.y = lift * tarsBody.stepHeightInMeters;
    }
  }

  debug(folder: DebugFolder) {
    folder.addBinding(config, "swingAngle", {
      label: "Leg swing while turning",
      min: 0,
      max: 0.6,
    });
  }
}

export const turn = new Turn();
