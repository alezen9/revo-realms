import type { Node, TextureNode } from "three/webgpu";
import {
  Break,
  dFdx,
  dFdy,
  float,
  Fn,
  getViewPosition,
  If,
  Loop,
  min,
  mix,
  screenSize,
  smoothstep,
  uint,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  getBlendedReceiverLevel,
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getReceiverLevel,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import {
  SHADOW_FULL_RANGE_LEVEL,
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_TEXELS,
} from "../shadowConfig";

const MAX_RECEIVER_SLOPE = 4;
const MIN_DETERMINANT = 1e-12;
const TEXEL_BIAS = 3;
const LAST_LOCAL_LEVEL = SHADOW_FULL_RANGE_LEVEL - 1;

export class ShadowSampler {
  constructor(
    private readonly depth: TextureNode,
    private readonly cache: ShadowPageCache,
  ) {}

  sampleDepth = Fn<[uv: Node<"vec2">], Node<"float">>(([uv]) => {
    const { depth } = this;
    const pixel = uv.mul(screenSize).toUVec2();
    return getReceiverDepth(depth, pixel);
  });

  // xyz -> world position
  // w -> view distance
  getReceiver = Fn<[uv: Node<"vec2">, depth: Node<"float">], Node<"vec4">>(
    ([uv, depth]) => {
      const projectionInverse = shadowClipmap.uCameraProjectionInverse;
      const view = getViewPosition(uv, depth, projectionInverse).toVar();
      const viewPosition = vec4(view, 1);
      const world = shadowClipmap.uCameraWorldMatrix.mul(viewPosition).xyz;
      return vec4(world, view.length());
    },
  );

  // 1 -> lit
  // 0 -> shadowed
  sample = Fn<
    [position: Node<"vec3">, viewDistance: Node<"float">],
    Node<"float">
  >(([position, viewDistance]) => {
    const { cache } = this;
    const lightPosition = getLightPosition(position).toVar();
    const sunDirection = shadowClipmap.uShadowDirection;
    const lightDistance = position.dot(sunDirection).toVar();
    const visibility = float(1).toVar();
    Loop(
      {
        start: uint(
          float(getReceiverLevel(viewDistance)).max(SHADOW_FULL_RANGE_LEVEL),
        ),
        end: uint(SHADOW_LEVEL_COUNT),
        type: "uint",
      },
      ({ i: level }) => {
        const pagePosition = lightPosition.div(getPageSize(level)).toVar();
        const coordinate = getPageCoordinate(pagePosition);
        const slot = cache.lookupPage(coordinate, level).toVar();
        If(slot.greaterThan(0), () => {
          const texel = getStoredTexel(pagePosition);
          visibility.assign(cache.isTexelLit(slot, texel, lightDistance));
          Break();
        });
      },
    );
    return visibility;
  });

  resolveVisibility = Fn<
    [receiver: Node<"vec4">, slope: Node<"vec2">],
    Node<"float">
  >(([receiver, slope]) => {
    const world = receiver.xyz;
    const blendedLevel = getBlendedReceiverLevel(receiver.w).toVar();
    const level = uint(blendedLevel).toVar();
    const minimumBand = blendedLevel.sub(LAST_LOCAL_LEVEL).max(0).toVar();
    const local = float(0).toVar();
    const distant = float(0).toVar();
    const previousBand = float(-1).toVar();

    If(level.lessThan(SHADOW_FULL_RANGE_LEVEL), () => {
      const band = vec3(-1, 0, minimumBand);
      const fine = this.sampleLevel(world, slope, level, band).toVar();
      local.assign(fine.x);
      previousBand.addAssign(fine.y);
      const fade = fine.y.greaterThan(0).select(blendedLevel.fract(), float(1));
      If(level.lessThan(LAST_LOCAL_LEVEL).and(fade.greaterThan(0)), () => {
        const next = this.sampleLevel(world, slope, level.add(1), band).toVar();
        local.assign(mix(fine.x, next.x, fade.mul(next.y)));
        previousBand.assign(fine.y.max(next.y).sub(1));
      });
    });

    Loop(
      { start: SHADOW_FULL_RANGE_LEVEL, end: SHADOW_LEVEL_COUNT, type: "uint" },
      ({ i }) => {
        const currentBand = float(i).sub(LAST_LOCAL_LEVEL);
        const band = vec3(previousBand, currentBand, minimumBand);
        const sample = this.sampleLevel(world, slope, i, band).toVar();
        distant.addAssign(sample.x);
        previousBand.assign(mix(previousBand, currentBand, sample.y));
      },
    );
    return float(1).sub(local.add(distant)).max(0);
  });

  // band.x -> previous resident band
  // band.y -> current band
  // band.z -> minimum band for the camera distance
  // x -> occlusion
  // y -> page residency
  private sampleLevel = Fn<
    [
      world: Node<"vec3">,
      slope: Node<"vec2">,
      level: Node<"uint">,
      band: Node<"vec3">,
    ],
    Node<"vec2">
  >(([world, slope, level, band]) => {
    const { cache } = this;
    const receiver = getShadowReceiver(world, level, slope).toVar();
    const coordinate = getPageCoordinate(receiver.xy);
    const slot = cache.lookupPage(coordinate, level).toVar();
    const blocked = float(0).toVar();
    If(cache.hasCasters(slot), () => {
      const pageSlope = slope.mul(getPageSize(level));
      blocked.assign(this.sampleTent(slot, receiver, pageSlope, band));
    });
    return vec2(blocked, float(slot.greaterThan(0)));
  });

  private sampleTent = Fn<
    [
      slot: Node<"uint">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      band: Node<"vec3">,
    ],
    Node<"float">
  >(([slot, receiver, slope, band]) => {
    const position = receiver.xy.fract().mul(SHADOW_PAGE_TEXELS).sub(1);
    const origin = position.floor().toVar();
    const fraction = position.sub(origin).toVar();
    const weightsX = getTentWeights(fraction.x);
    const weightsY = getTentWeights(fraction.y);
    const base = uvec2(origin.add(SHADOW_PAGE_APRON)).toVar();
    const row = this.sampleTentRow;
    const top = row(slot, base, receiver, slope, band);
    const middle = row(slot, base.add(uvec2(0, 1)), receiver, slope, band);
    const bottom = row(slot, base.add(uvec2(0, 2)), receiver, slope, band);

    const topSum = addTentRow(float(0), top, weightsX, weightsY.x);
    const middleSum = addTentRow(topSum, middle, weightsX, weightsY.y);
    return addTentRow(middleSum, bottom, weightsX, weightsY.z);
  });

  private sampleTentRow = Fn<
    [
      slot: Node<"uint">,
      start: Node<"uvec2">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      band: Node<"vec3">,
    ],
    Node<"vec3">
  >(([slot, start, receiver, slope, band]) => {
    const middle = start.add(uvec2(1, 0));
    const end = start.add(uvec2(2, 0));
    const left = this.sampleTentTexel(slot, start, receiver, slope, band);
    const center = this.sampleTentTexel(slot, middle, receiver, slope, band);
    const right = this.sampleTentTexel(slot, end, receiver, slope, band);
    return vec3(left, center, right);
  });

  private sampleTentTexel = Fn<
    [
      slot: Node<"uint">,
      texel: Node<"uvec2">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
      band: Node<"vec3">,
    ],
    Node<"float">
  >(([slot, texel, receiver, slope, band]) => {
    const texelCenter = vec2(texel).add(0.5 - SHADOW_PAGE_APRON);
    const texelUv = texelCenter.div(SHADOW_PAGE_TEXELS);
    const position = receiver.xy.floor().add(texelUv);
    const pageOffset = position.sub(receiver.xy);
    const distance = receiver.z.add(slope.dot(pageOffset));
    const gap = this.cache.getBlockerGap(slot, texel, distance).toVar();
    const contactFade = smoothstep(0.75, 3.5, gap);
    const mediumFade = smoothstep(12, 28, gap);
    const wideFade = smoothstep(28, 56, gap);
    const target = contactFade.add(mediumFade).add(wideFade).max(band.z);
    const coverage = band.xy.add(1).sub(target).clamp(0, 1).toVar();
    const weight = coverage.y.sub(coverage.x);
    return gap.greaterThan(receiver.w).select(weight, float(0));
  });
}

export const getReceiverDepth = Fn<
  [depth: TextureNode, pixel: Node<"uvec2">],
  Node<"float">
>(([depth, pixel]) => {
  return min(
    depth.load(pixel).level(uint(0)).r,
    depth.load(pixel).level(uint(1)).r,
    depth.load(pixel).level(uint(2)).r,
    depth.load(pixel).level(uint(3)).r,
  );
});

export const getReceiverSlope = Fn<[world: Node<"vec3">], Node<"vec2">>(
  ([world]) => {
    const lightPosition = getLightPosition(world);
    const lightDistance = world.dot(shadowClipmap.uShadowDirection);
    const lightDx = dFdx(lightPosition).toVar();
    const lightDy = dFdy(lightPosition).toVar();
    const distanceDx = dFdx(lightDistance).toVar();
    const distanceDy = dFdy(lightDistance).toVar();
    const determinant = lightDx.x.mul(lightDy.y).sub(lightDx.y.mul(lightDy.x));
    const determinantSize = determinant.abs();
    const divisor = determinantSize.max(MIN_DETERMINANT);
    const safeDeterminant = determinant
      .greaterThanEqual(0)
      .select(divisor, divisor.negate());
    const slopeX = distanceDx.mul(lightDy.y).sub(distanceDy.mul(lightDx.y));
    const slopeY = lightDx.x.mul(distanceDy).sub(lightDy.x.mul(distanceDx));
    const slope = vec2(slopeX, slopeY).div(safeDeterminant);
    const slopeLength = slope.length().max(MAX_RECEIVER_SLOPE);
    const slopeScale = float(MAX_RECEIVER_SLOPE).div(slopeLength);
    const clampedSlope = slope.mul(slopeScale);
    const hasSlope = determinantSize.greaterThan(MIN_DETERMINANT);
    return hasSlope.select(clampedSlope, vec2(0));
  },
);

// xy -> page position
// z -> light distance
// w -> depth bias
const getShadowReceiver = Fn<
  [world: Node<"vec3">, level: Node<"uint">, slope: Node<"vec2">],
  Node<"vec4">
>(([world, level, slope]) => {
  const pageSize = getPageSize(level).toVar();
  const texelMeters = pageSize.div(SHADOW_PAGE_TEXELS);
  const slopeBias = slope.mul(pageSize).length().div(SHADOW_PAGE_TEXELS);
  const bias = texelMeters.mul(TEXEL_BIAS).add(slopeBias);
  const pagePosition = getLightPosition(world).div(pageSize);
  const lightDistance = world.dot(shadowClipmap.uShadowDirection);
  return vec4(pagePosition, lightDistance, bias);
});

const getStoredTexel = Fn<[pagePosition: Node<"vec2">], Node<"uvec2">>(
  ([pagePosition]) => {
    const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS).floor();
    const texel = pageTexel.clamp(0, SHADOW_PAGE_TEXELS - 1);
    return uvec2(texel.add(SHADOW_PAGE_APRON));
  },
);

const getTentWeights = Fn<[fraction: Node<"float">], Node<"vec3">>(
  ([fraction]) => vec3(float(1).sub(fraction).mul(0.5), 0.5, fraction.mul(0.5)),
);

const addTentRow = Fn<
  [
    sum: Node<"float">,
    row: Node<"vec3">,
    weights: Node<"vec3">,
    rowWeight: Node<"float">,
  ],
  Node<"float">
>(([sum, row, weights, rowWeight]) => {
  const left = row.x.mul(weights.x.mul(rowWeight));
  const middle = row.y.mul(weights.y.mul(rowWeight));
  const right = row.z.mul(weights.z.mul(rowWeight));
  return sum.add(left).add(middle).add(right);
});
