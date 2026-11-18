import { Fn, float, floor, instancedArray, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { config } from "./expedition33FlagConfig";

const { COUNT, POINTS_X, SEGMENTS_X, SEGMENTS_Y } = config;
const EPSILON = 1e-5;

export const createParticleBuffer = () => instancedArray(COUNT, "vec4");
export type ParticleBuffer = ReturnType<typeof createParticleBuffer>;

// x -> column, y -> row, z -> widthRatio (0 staff, 1 free edge),
// w -> heightRatio (0 top, 1 bottom)
export const getGridCoordinates = Fn<[index: Node<"uint">], Node<"vec4">>(
  ([index]) => {
    const row = floor(float(index).div(POINTS_X));
    const column = float(index).mod(POINTS_X);
    const widthRatio = column.div(SEGMENTS_X);
    const heightRatio = row.div(SEGMENTS_Y);
    return vec4(column, row, widthRatio, heightRatio);
  },
);

export const getParticleIndex = Fn<
  [column: Node<"float">, row: Node<"float">],
  Node<"uint">
>(([column, row]) =>
  row
    .clamp(0, SEGMENTS_Y)
    .mul(POINTS_X)
    .add(column.clamp(0, SEGMENTS_X))
    .toUint(),
);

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
