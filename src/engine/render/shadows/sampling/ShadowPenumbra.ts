import { Vector2 } from "three";
import type { Node, UniformNode } from "three/webgpu";
import {
  float,
  Fn,
  If,
  Loop,
  mat2,
  mix,
  texture,
  uint,
  uniformArray,
  uvec2,
  uvec3,
  uvec4,
  vec2,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import {
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import {
  SHADOW_MAX_PENUMBRA_METERS,
  SHADOW_MAX_RADIUS_TEXELS,
  SHADOW_PAGE_APRON,
  SHADOW_PAGE_OFFSET,
  SHADOW_PAGE_TEXELS,
} from "../shadowConfig";

const SEARCH_SAMPLES = 16;
const FILTER_SAMPLES = 16;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TEXEL_BIAS = 3;
const NOISE_TEXELS = 512;

export class ShadowPenumbra {
  private readonly uSearchOffsets = uniformArray(
    searchOffsets,
    "vec2" as const,
  );
  private readonly uFilterOffsets = uniformArray(
    filterOffsets,
    "vec2" as const,
  );

  constructor(
    private readonly cache: ShadowPageCache,
    private readonly uLightRadius: UniformNode<"float", number>,
  ) {}

  // x -> penumbra radius in meters
  // y -> blocker count
  searchBlockers = Fn<
    [world: Node<"vec3">, slope: Node<"vec2">, level: Node<"uint">],
    Node<"vec2">
  >(([world, slope, level]) => {
    const { cache, uLightRadius } = this;
    const pageSize = getPageSize(level).toVar();
    const texelMeters = pageSize.div(SHADOW_PAGE_TEXELS).toVar();
    const position = getLightPosition(world).div(pageSize).toVar();
    const distance = world.dot(shadowClipmap.uShadowDirection).toVar();
    const maxGap = distance.sub(shadowClipmap.uMinimumLightDistance).max(0);
    const searchRadiusMeters = maxGap
      .mul(uLightRadius)
      .min(SHADOW_MAX_PENUMBRA_METERS);
    const radiusTexels = searchRadiusMeters.div(texelMeters).toVar();
    const start = getFootprintStart(position, radiusTexels).toVar();
    const slots = this.lookupFootprint(position, radiusTexels, level).toVar();

    const blockers = vec2(0).toVar();
    If(this.hasCasters(slots), () => {
      const center = position.sub(start).mul(SHADOW_PAGE_TEXELS).toVar();
      const depthGradient = slope.mul(texelMeters).toVar();
      const bias = getBias(texelMeters, depthGradient).toVar();
      const totalGap = float(0).toVar();
      const blockerCount = float(0).toVar();
      Loop(SEARCH_SAMPLES, ({ i }) => {
        const offset = this.uSearchOffsets.element(i).mul(radiusTexels);
        const tap = center.add(offset).toVar();
        const slot = getTapSlot(slots, tap);
        const local = tap.mod(SHADOW_PAGE_TEXELS).floor();
        const texel = uvec2(local.add(SHADOW_PAGE_APRON));
        const tapDistance = distance.add(depthGradient.dot(offset));
        const gap = cache.getBlockerGap(slot, texel, tapDistance, bias).toVar();
        totalGap.addAssign(gap);
        blockerCount.addAssign(float(gap.greaterThan(0)));
      });
      const averageGap = totalGap.div(blockerCount.max(1));
      const radius = averageGap.mul(uLightRadius).min(searchRadiusMeters);
      blockers.assign(vec2(radius, blockerCount));
    });
    return blockers;
  });

  // x -> visibility
  // y -> 1 when the whole footprint is resident
  filterVisibility = Fn<
    [
      world: Node<"vec3">,
      slope: Node<"vec2">,
      radiusMeters: Node<"float">,
      level: Node<"uint">,
      rotation: Node<"float">,
    ],
    Node<"vec2">
  >(([world, slope, radiusMeters, level, rotation]) => {
    const pageSize = getPageSize(level).toVar();
    const texelMeters = pageSize.div(SHADOW_PAGE_TEXELS).toVar();
    const position = getLightPosition(world).div(pageSize).toVar();
    const distance = world.dot(shadowClipmap.uShadowDirection).toVar();
    const radiusTexels = radiusMeters
      .div(texelMeters)
      .min(SHADOW_MAX_RADIUS_TEXELS)
      .toVar();
    const start = getFootprintStart(position, radiusTexels).toVar();
    const slots = this.lookupFootprint(position, radiusTexels, level).toVar();
    const isResident = slots.x
      .greaterThan(0)
      .and(slots.y.greaterThan(0))
      .and(slots.z.greaterThan(0))
      .and(slots.w.greaterThan(0));

    const visibility = float(1).toVar();
    If(this.hasCasters(slots), () => {
      const center = position.sub(start).mul(SHADOW_PAGE_TEXELS).toVar();
      const depthGradient = slope.mul(texelMeters).toVar();
      const bias = getBias(texelMeters, depthGradient).toVar();
      const visibilitySum = float(0).toVar();
      const sampleCount = radiusTexels
        .greaterThan(0)
        .select(uint(FILTER_SAMPLES), uint(1))
        .toVar();
      // rotate() inside the loop would compute sine and cosine for every tap
      const cosine = rotation.cos().toVar();
      const sine = rotation.sin().toVar();
      const rotationMatrix = mat2(cosine, sine, sine.negate(), cosine).toVar();
      Loop({ start: uint(0), end: sampleCount, type: "uint" }, ({ i }) => {
        const offset = rotationMatrix
          .mul(this.uFilterOffsets.element(i))
          .mul(radiusTexels)
          .toVar();
        const tap = center.add(offset).toVar();
        const slot = getTapSlot(slots, tap).toVar();
        const tapDistance = distance.add(depthGradient.dot(offset)).sub(bias);
        visibilitySum.addAssign(this.sampleBilinear(slot, tap, tapDistance));
      });
      visibility.assign(visibilitySum.div(float(sampleCount)));
    });
    return vec2(visibility, float(isResident));
  });

  // xy -> top left, top right slots
  // zw -> bottom left, bottom right slots
  private lookupFootprint = Fn<
    [position: Node<"vec2">, radiusTexels: Node<"float">, level: Node<"uint">],
    Node<"uvec4">
  >(([position, radiusTexels, level]) => {
    const { cache } = this;
    const extent = radiusTexels.div(SHADOW_PAGE_TEXELS);
    const first = getPageCoordinate(position.sub(extent)).toVar();
    const last = getPageCoordinate(position.add(extent)).toVar();
    const topLeft = cache.lookupPage(first, level).toVar();
    const slots = uvec4(topLeft).toVar();
    const spansPages = first.x.notEqual(last.x).or(first.y.notEqual(last.y));
    If(spansPages, () => {
      slots.y.assign(cache.lookupPage(uvec2(last.x, first.y), level));
      slots.z.assign(cache.lookupPage(uvec2(first.x, last.y), level));
      slots.w.assign(cache.lookupPage(last, level));
    });
    return slots;
  });

  private hasCasters = Fn<[slots: Node<"uvec4">], Node<"bool">>(([slots]) => {
    const { cache } = this;
    return cache
      .hasCasters(slots.x)
      .or(cache.hasCasters(slots.y))
      .or(cache.hasCasters(slots.z))
      .or(cache.hasCasters(slots.w));
  });

  private sampleBilinear = Fn<
    [slot: Node<"uint">, tap: Node<"vec2">, distance: Node<"float">],
    Node<"float">
  >(([slot, tap, distance]) => {
    const { cache } = this;
    const local = tap.mod(SHADOW_PAGE_TEXELS).add(SHADOW_PAGE_APRON - 0.5);
    const base = uvec2(local.floor()).toVar();
    const fraction = local.fract().toVar();
    const topLeft = cache.isTexelLit(slot, base, distance);
    const topRight = cache.isTexelLit(slot, base.add(uvec2(1, 0)), distance);
    const bottomLeft = cache.isTexelLit(slot, base.add(uvec2(0, 1)), distance);
    const bottomRight = cache.isTexelLit(slot, base.add(uvec2(1, 1)), distance);
    const top = mix(topLeft, topRight, fraction.x);
    const bottom = mix(bottomLeft, bottomRight, fraction.x);
    return mix(top, bottom, fraction.y);
  });
}

// world cells of receiver texel size keep the grain near pixel size, where
// light texels would stretch into streaks on ground lit at a grazing angle
export const getFilterRotation = Fn<
  [world: Node<"vec3">, level: Node<"uint">],
  Node<"float">
>(([world, level]) => {
  const noise = texture(assets.resources.noise);
  const cellMeters = getPageSize(level).div(SHADOW_PAGE_TEXELS);
  const cell = uvec3(world.div(cellMeters).floor().add(SHADOW_PAGE_OFFSET))
    .mod(NOISE_TEXELS)
    .toVar();
  // every height gets its own offset, so walls do not repeat one noise row
  const rowOffset = uint(noise.load(uvec2(cell.y, 0)).b.mul(NOISE_TEXELS));
  const noiseTexel = cell.xz.add(rowOffset).mod(NOISE_TEXELS);
  return noise.load(noiseTexel).b.mul(Math.PI * 2);
});

const getFootprintStart = Fn<
  [position: Node<"vec2">, radiusTexels: Node<"float">],
  Node<"vec2">
>(([position, radiusTexels]) =>
  position.sub(radiusTexels.div(SHADOW_PAGE_TEXELS)).floor(),
);

const getBias = Fn<
  [texelMeters: Node<"float">, depthGradient: Node<"vec2">],
  Node<"float">
>(([texelMeters, depthGradient]) =>
  texelMeters.mul(TEXEL_BIAS).add(depthGradient.length()),
);

// the footprint diameter fits one page, so all taps fall in these four slots
const getTapSlot = Fn<[slots: Node<"uvec4">, tap: Node<"vec2">], Node<"uint">>(
  ([slots, tap]) => {
    const isRight = tap.x.greaterThanEqual(SHADOW_PAGE_TEXELS);
    const isBottom = tap.y.greaterThanEqual(SHADOW_PAGE_TEXELS);
    const top = isRight.select(slots.y, slots.x);
    const bottom = isRight.select(slots.w, slots.z);
    return isBottom.select(bottom, top);
  },
);

const diskOffset = (index: number, radius: number) => {
  const angle = index * GOLDEN_ANGLE;
  return new Vector2(Math.cos(angle), Math.sin(angle)).multiplyScalar(radius);
};

const searchOffsets: Vector2[] = [];
const filterOffsets: Vector2[] = [];
for (let index = 0; index < SEARCH_SAMPLES; index++) {
  const radius = index / SEARCH_SAMPLES;
  searchOffsets.push(diskOffset(index, radius));
}
for (let index = 0; index < FILTER_SAMPLES; index++) {
  const radius = Math.sqrt((index + 0.5) / FILTER_SAMPLES);
  filterOffsets.push(diskOffset(index, radius));
}
