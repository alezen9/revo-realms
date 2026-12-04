import { uniform } from "three/tsl";

export const config = {
  ROCKS: [
    "lake-rock-4",
    "lake-rock-1",
    "lake-rock-2",
    "lake-rock-3",
    "lake-rock-5",
  ],
};

export const uniforms = {
  uDiffuseScale: uniform(3),
  uUvScale: uniform(0.25),
};
