import { MathUtils, Vector2, Vector3 } from "three";
import type { Node } from "three/webgpu";
import {
  ceil,
  exp2,
  Fn,
  log2,
  smoothstep,
  uint,
  uniform,
  uniformArray,
  uvec3,
  vec3,
  vec4,
} from "three/tsl";
import {
  SHADOW_COLUMNS_PER_LEVEL,
  SHADOW_FIRST_LEVEL_REACH_METERS,
  SHADOW_FIRST_TEXEL_METERS,
  SHADOW_LAST_LEVEL,
  SHADOW_LEVEL_COUNT,
  SHADOW_LIGHT_SIZE_DEGREES,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
  SHADOW_PAGES_ACROSS,
  SHADOW_SLICE_COUNT,
} from "../shadowConfig";
import { timeOfDay } from "../../../environment/TimeOfDay";
import { stage } from "../../Stage";
import { atmosphere } from "../../atmosphere/Atmosphere";
import { ShadowLevelLight } from "./ShadowLevelLight";

// past this a level's pages are drawn again, so casters away
// from the level's own distance never drift more than this off their shadow
const MAX_SUN_SHIFT_IN_TEXELS = 0.25;
// levels take turns, so the sun moving never draws all of them in one frame
const SUN_SHIFT_PER_TURN_IN_TEXELS =
  MAX_SUN_SHIFT_IN_TEXELS / SHADOW_LEVEL_COUNT;
const LEVEL_FADE = 0.25;
const MIN_LIGHT_HEIGHT = 1e-3;
const APRON_IN_PAGES = SHADOW_PAGE_APRON / SHADOW_PAGE_TEXELS;
// keeps page coordinates positive on both sides of the world origin
const PAGE_COORDINATE_OFFSET = 1_000_000;
const ALL_SLICES = 2 ** SHADOW_SLICE_COUNT - 1;
const ALL_LEVELS = 2 ** SHADOW_LEVEL_COUNT - 1;
const WINDOW_SIZE = uvec3(
  SHADOW_PAGES_ACROSS,
  SHADOW_PAGES_ACROSS,
  SHADOW_SLICE_COUNT,
);
const HALF_WINDOW_SIZE = uvec3(
  SHADOW_PAGES_ACROSS / 2,
  SHADOW_PAGES_ACROSS / 2,
  SHADOW_SLICE_COUNT / 2,
);

export class ShadowClipmap {
  readonly levelLights = createLevelLights();
  readonly uPageMatrices = uniformArray<"mat4">(
    this.levelLights.map(({ pageMatrix }) => pageMatrix),
    "mat4",
  );
  readonly uReadMatrices = uniformArray<"mat4">(
    this.levelLights.map(({ readMatrix }) => readMatrix),
    "mat4",
  );
  // one bit per level whose pages are drawn again this frame
  readonly uTurnedLevels = uniform(0, "uint");
  readonly uLightRadius = uniform(getLightRadius(SHADOW_LIGHT_SIZE_DEGREES));
  // world height no caster reaches above
  readonly uCastersTop = uniform(0);
  // texels of the first level, per meter from a surface up to that height
  readonly uBlurPerCasterHeight = uniform(0);
  // a pixel's width in meters, one meter in front of the camera
  readonly uPixelWidthPerMeter = uniform(0);
  readonly uCameraPosition = uniform(new Vector3());
  readonly drawingBufferSize = new Vector2();
  lightSizeInDegrees = SHADOW_LIGHT_SIZE_DEGREES;
  private readonly sunRay = new Vector3();
  private lightRevision = -1;

  update() {
    const camera = stage.currentCamera;
    const directionToLight = atmosphere.uLightDirection.value;
    const lightRevision = timeOfDay.jumpRevision;
    const { uLightRadius, uCameraPosition, uTurnedLevels } = this;
    this.sunRay.copy(directionToLight).negate();
    uCameraPosition.value.setFromMatrixPosition(camera.matrixWorld);
    const lightRadius = getLightRadius(this.lightSizeInDegrees);
    const hasLightSizeChanged = uLightRadius.value !== lightRadius;
    const hasLightJumped = lightRevision !== this.lightRevision;
    uLightRadius.value = lightRadius;
    this.lightRevision = lightRevision;
    const rayPerHeight = 1 / Math.max(directionToLight.y, MIN_LIGHT_HEIGHT);
    this.uBlurPerCasterHeight.value =
      (rayPerHeight * lightRadius) / SHADOW_FIRST_TEXEL_METERS;

    uTurnedLevels.value = 0;
    if (hasLightJumped || hasLightSizeChanged) this.resetLevels();
    else this.turnLevels();

    // element 5 is 1 / tan(half the vertical field of view)
    const viewHeightPerMeter = 2 / camera.projectionMatrix.elements[5];
    const pixelWidthPerMeter = viewHeightPerMeter / this.drawingBufferSize.y;
    this.uPixelWidthPerMeter.value = pixelWidthPerMeter;
  }

  redrawAll() {
    this.uTurnedLevels.value = ALL_LEVELS;
  }

  private resetLevels() {
    const { levelLights, sunRay, uLightRadius } = this;
    for (const light of levelLights) {
      light.setLightRadius(uLightRadius.value);
      light.reset(sunRay);
      light.followSun(sunRay, uLightRadius.value);
    }
    this.redrawAll();
  }

  private turnLevels() {
    const { levelLights, sunRay, uCameraPosition } = this;
    const { uLightRadius, uTurnedLevels } = this;
    let shortestShiftSquared = Infinity;
    let farthestLight = levelLights[0];
    for (const light of levelLights) {
      light.followSun(sunRay, uLightRadius.value);
      const { shiftSquared } = light;
      shortestShiftSquared = Math.min(shortestShiftSquared, shiftSquared);
      if (shiftSquared > farthestLight.shiftSquared) farthestLight = light;
    }
    const isNextTurn =
      shortestShiftSquared >= SUN_SHIFT_PER_TURN_IN_TEXELS ** 2;
    for (let level = 0; level < SHADOW_LEVEL_COUNT; level++) {
      const light = levelLights[level];
      const isItsTurn = isNextTurn && light === farthestLight;
      const isTooFarOff = light.shiftSquared > MAX_SUN_SHIFT_IN_TEXELS ** 2;
      if (!isItsTurn && !isTooFarOff) continue;
      light.turn(sunRay, uCameraPosition.value);
      light.followSun(sunRay, uLightRadius.value);
      uTurnedLevels.value |= 1 << level;
    }
  }
}

const createLevelLights = () => {
  const lights: ShadowLevelLight[] = [];
  for (let level = 0; level < SHADOW_LEVEL_COUNT; level++)
    lights.push(new ShadowLevelLight(level));
  return lights;
};

const getLightRadius = (sizeInDegrees: number) =>
  Math.tan(MathUtils.degToRad(sizeInDegrees) / 2);

export const shadowClipmap = new ShadowClipmap();

// where a point falls among the pages of a level as they were drawn
// xy -> page widths across the sun rays
// z -> slices along them, away from the sun
export const getPagePosition = Fn<
  [world: Node<"vec3">, level: Node<"uint">],
  Node<"vec3">
>(([world, level]) => {
  const matrix = shadowClipmap.uPageMatrices.element(level);
  return matrix.mul(vec4(world, 1)).xyz;
});

// where a level reads the shadow of a point, following the sun since the pages were drawn
export const getReadPosition = Fn<
  [world: Node<"vec3">, level: Node<"uint">],
  Node<"vec3">
>(([world, level]) => {
  const matrix = shadowClipmap.uReadMatrices.element(level);
  return matrix.mul(vec4(world, 1)).xyz;
});

// how far a box reaches from its center, in pages of a level
export const getBoxReach = Fn<
  [halfSize: Node<"vec3">, level: Node<"uint">],
  Node<"vec3">
>(([halfSize, level]) => {
  const matrix = shadowClipmap.uPageMatrices.element(level);
  const reachX = matrix.mul(vec4(halfSize.x, 0, 0, 0)).xyz.abs();
  const reachY = matrix.mul(vec4(0, halfSize.y, 0, 0)).xyz.abs();
  const reachZ = matrix.mul(vec4(0, 0, halfSize.z, 0)).xyz.abs();
  return reachX.add(reachY).add(reachZ);
});

// integer part -> level
// fraction -> crossfade toward the next coarser level
export const getFinestLevel = Fn<[viewDistance: Node<"float">], Node<"float">>(
  ([viewDistance]) => {
    const pixelMeters = viewDistance.mul(shadowClipmap.uPixelWidthPerMeter);
    // so a level's texels span one to two pixels
    const pixelLevel = log2(pixelMeters.div(SHADOW_FIRST_TEXEL_METERS));
    // a level's pages only reach so far around the camera
    const reachLevel = log2(viewDistance.div(SHADOW_FIRST_LEVEL_REACH_METERS));
    const continuousLevel = pixelLevel.max(reachLevel).max(-LEVEL_FADE).toVar();
    const level = ceil(continuousLevel).toVar();
    const progress = continuousLevel.sub(level).add(1);
    const fade = smoothstep(1 - LEVEL_FADE, 1, progress);
    return level.add(fade).min(SHADOW_LAST_LEVEL);
  },
);

// smallest blur a surface can get, in texels of the first level
export const getSmallestBlur = Fn<[finestLevel: Node<"float">], Node<"float">>(
  ([finestLevel]) => {
    const level = finestLevel.floor().toVar();
    const fade = finestLevel.sub(level);
    return exp2(level).mul(fade.add(1));
  },
);

// the coarsest level with a caster a surface can see, the sun ray passes the tops of the others
export const getLastLevel = Fn<
  [height: Node<"float">, smallestBlur: Node<"float">],
  Node<"uint">
>(([height, smallestBlur]) => {
  const casterRoom = shadowClipmap.uCastersTop.sub(height);
  const farthestBlur = casterRoom.mul(shadowClipmap.uBlurPerCasterHeight);
  const largestBlur = farthestBlur.max(smallestBlur);
  // a level starts to show casters at half a texel of blur
  const lastLevel = log2(largestBlur).floor().add(1);
  return uint(lastLevel.min(SHADOW_LAST_LEVEL));
});

export const getPageCoordinate = Fn<
  [pagePosition: Node<"vec3">],
  Node<"uvec3">
>(([pagePosition]) => uvec3(pagePosition.floor().add(PAGE_COORDINATE_OFFSET)));

// first corner of a page
export const getPageOrigin = Fn<[coordinate: Node<"uvec3">], Node<"vec3">>(
  ([coordinate]) => vec3(coordinate).sub(PAGE_COORDINATE_OFFSET),
);

// the pages of a level that only differ by slice
export const getColumn = Fn<
  [coordinate: Node<"uvec3">, level: Node<"uint">],
  Node<"uint">
>(([coordinate, level]) => {
  const wrapped = coordinate.xy.mod(SHADOW_PAGES_ACROSS).toVar();
  const row = level.mul(SHADOW_PAGES_ACROSS).add(wrapped.y);
  return row.mul(SHADOW_PAGES_ACROSS).add(wrapped.x);
});

export const getPageKey = Fn<
  [column: Node<"uint">, slice: Node<"uint">],
  Node<"uint">
>(([column, slice]) => {
  const wrappedSlice = slice.mod(SHADOW_SLICE_COUNT);
  return column.mul(SHADOW_SLICE_COUNT).add(wrappedSlice);
});

// one bit per slice of a column, set from the first through the last
export const getSliceBits = Fn<
  [first: Node<"uint">, last: Node<"uint">],
  Node<"uint">
>(([first, last]) => {
  const skippedCount = first.add(SHADOW_SLICE_COUNT - 1).sub(last);
  const run = uint(ALL_SLICES).shiftRight(skippedCount).toVar();
  // shifts wrap at 32, the same as slices do
  const start = first.mod(SHADOW_SLICE_COUNT).toVar();
  const wrappedPart = run.shiftRight(uint(SHADOW_SLICE_COUNT).sub(start));
  return run.shiftLeft(start).bitOr(wrappedPart);
});

const getWindowStart = Fn<[level: Node<"uint">], Node<"uvec3">>(([level]) => {
  const { uCameraPosition } = shadowClipmap;
  const cameraPosition = getPagePosition(uCameraPosition, level);
  const cameraPage = getPageCoordinate(cameraPosition);
  return cameraPage.sub(HALF_WINDOW_SIZE);
});

export const getWindowPage = Fn<[key: Node<"uint">], Node<"uvec3">>(([key]) => {
  const column = key.div(SHADOW_SLICE_COUNT).toVar();
  const row = column.div(SHADOW_PAGES_ACROSS);
  const level = column.div(SHADOW_COLUMNS_PER_LEVEL);
  const wrapped = uvec3(column, row, key).mod(WINDOW_SIZE);
  const start = getWindowStart(level).toVar();
  const offset = wrapped.add(WINDOW_SIZE).sub(start.mod(WINDOW_SIZE));
  return start.add(offset.mod(WINDOW_SIZE));
});

export const isPageInWindow = Fn<
  [coordinate: Node<"uvec3">, level: Node<"uint">],
  Node<"bool">
>(([coordinate, level]) => {
  // uint wraps, so a page before the start fails too
  const offset = coordinate.sub(getWindowStart(level)).toVar();
  return offset.x
    .lessThan(SHADOW_PAGES_ACROSS)
    .and(offset.y.lessThan(SHADOW_PAGES_ACROSS))
    .and(offset.z.lessThan(SHADOW_SLICE_COUNT));
});

// the pages a box draws into, clipped to the level's window
export const getFirstPage = Fn<
  [minimum: Node<"vec3">, level: Node<"uint">],
  Node<"uvec3">
>(([minimum, level]) => {
  const corner = minimum.sub(vec3(APRON_IN_PAGES, APRON_IN_PAGES, 0));
  const first = getPageCoordinate(corner);
  return uvec3(vec3(first).max(vec3(getWindowStart(level))));
});

export const getLastPage = Fn<
  [maximum: Node<"vec3">, level: Node<"uint">],
  Node<"uvec3">
>(([maximum, level]) => {
  const corner = maximum.add(vec3(APRON_IN_PAGES, APRON_IN_PAGES, 0));
  const last = getPageCoordinate(corner);
  const windowEnd = getWindowStart(level).add(WINDOW_SIZE).sub(1);
  return uvec3(vec3(last).min(vec3(windowEnd)));
});
