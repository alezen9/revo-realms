import {
  float,
  floor,
  Fn,
  instancedArray,
  instanceIndex,
  int,
  max,
  smoothstep,
  uniform,
  vec2,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { uGameTimeInSeconds } from "../../../engine/loop/gameTime";
import { ComputeTasks } from "../../../engine/render/compute/ComputeTask";
import { player } from "../../player/Player";

// about one blade per cell, blades that share a cell go down together
const CELL_SIZE_IN_METERS = 0.125;
const CELLS_PER_SIDE = 1024;
const STAMP_CELLS = 24;
export const LONGEST_RECOVERY_IN_SECONDS = 15;

export const trailUniforms = {
  uPressRadius: uniform(0.75),
  uRecoverySeconds: uniform(3),
};

// remembers when the ground was last pressed, wraps every 128 m, further than any grass
class Trail extends ComputeTasks {
  // x -> game time of the last press
  private readonly data1 = instancedArray(
    new Float32Array(CELLS_PER_SIDE ** 2).fill(-LONGEST_RECOVERY_IN_SECONDS),
    "float",
  );
  readonly updateNodes;

  constructor() {
    super("Trail");
    this.updateNodes = [this.pressGround().compute(STAMP_CELLS ** 2, [64])];
  }

  private computeIndex = Fn<[cell: Node<"vec2">], Node<"int">>(([cell]) => {
    const column = int(cell.x).bitAnd(CELLS_PER_SIDE - 1);
    const row = int(cell.y).bitAnd(CELLS_PER_SIDE - 1);
    return row.mul(CELLS_PER_SIDE).add(column);
  });

  private pressGround = Fn(() => {
    const { uPressRadius, uRecoverySeconds } = trailUniforms;
    const slot = vec2(
      instanceIndex.mod(STAMP_CELLS),
      instanceIndex.div(STAMP_CELLS),
    );
    const cell = floor(player.uPosition.xz.div(CELL_SIZE_IN_METERS))
      .add(slot)
      .sub(STAMP_CELLS / 2);
    const cellCenter = cell.add(0.5).mul(CELL_SIZE_IN_METERS);
    const pressure = smoothstep(
      uPressRadius,
      uPressRadius.mul(0.5),
      cellCenter.distance(player.uPosition.xz),
    ).mul(player.uIsGrounded);
    const pressTime = uGameTimeInSeconds.sub(
      float(1).sub(pressure).mul(uRecoverySeconds),
    );
    const lastPress = this.data1.element(this.computeIndex(cell));
    lastPress.assign(max(lastPress, pressTime));
  });

  // 1 right after a press, back to 0 once the ground has recovered
  samplePressure = Fn<[xz: Node<"vec2">], Node<"float">>(([xz]) => {
    const lastPress = this.data1.element(
      this.computeIndex(floor(xz.div(CELL_SIZE_IN_METERS))),
    );
    const sincePress = uGameTimeInSeconds.sub(lastPress);
    return float(1).sub(sincePress.div(trailUniforms.uRecoverySeconds)).clamp();
  });
}

export const trail = new Trail();
