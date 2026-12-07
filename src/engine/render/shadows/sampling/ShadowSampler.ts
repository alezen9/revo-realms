import type { Node } from "three/webgpu";
import {
  Break,
  dFdx,
  dFdy,
  float,
  Fn,
  getViewPosition,
  If,
  Loop,
  mix,
  screenSize,
  texture,
  textureLoad,
  uint,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import {
  MAIN_SCENE_PASS_SAMPLES,
  type MainScenePass,
} from "../../passes/MainScenePass";
import { stage } from "../../Stage";
import type { ShadowLayer } from "../layers/ShadowLayer";
import {
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getReceiverLevel,
  getReceiverLevelFade,
  getSoftReceiverLevel,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_SOFT_RECEIVER_THRESHOLD,
} from "../shadowConfig";
import type { ShadowFilter } from "./ShadowFilter";

const MAX_RECEIVER_SLOPE = 4;
const SURFACE_SPLIT_RATIO = 0.01;
const MIN_DETERMINANT = 1e-12;
const NOISE_SIZE = 512;

export class ShadowSampler {
  constructor(
    private readonly scene: MainScenePass,
    readonly filter: ShadowFilter,
    private readonly staticLayer: ShadowLayer,
    private readonly dynamicLayer: ShadowLayer,
  ) {}

  sampleDepth = Fn<[uv: Node<"vec2">], Node<"float">>(
    ([uv]) => this.scene.depth.sample(uv).r,
  );

  // xyz -> world position, w -> view distance
  getReceiver = Fn<[uv: Node<"vec2">, depth: Node<"float">], Node<"vec4">>(
    ([uv, depth]) => {
      const projectionInverse = stage.uCurrentCameraProjectionInverse;
      const view = getViewPosition(uv, depth, projectionInverse).toVar();
      const viewPosition = vec4(view, 1);
      const world = stage.uCurrentCameraWorldMatrix.mul(viewPosition).xyz;
      return vec4(world, view.length());
    },
  );

  getSoftness = Fn<[uv: Node<"vec2">], Node<"float">>(
    ([uv]) => this.scene.softShadow.sample(uv).r,
  );

  getSurfaceLevel = Fn<
    [uv: Node<"vec2">, receiver: Node<"vec4">],
    Node<"uint">
  >(([uv, receiver]) => {
    const softness = this.getSoftness(uv).toVar();
    const isSoftReceiver = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
    const softLevel = getDitheredSoftLevel(receiver, softness);
    const receiverLevel = getReceiverLevel(receiver.w);
    return isSoftReceiver.select(softLevel, receiverLevel);
  });

  resolveVisibility = Fn<
    [uv: Node<"vec2">, depth: Node<"float">, receiver: Node<"vec4">],
    Node<"float">
  >(([uv, depth, receiver]) => {
    const world = receiver.xyz;
    const viewDistance = receiver.w.toVar();
    const softness = this.getSoftness(uv).toVar();
    const lightPosition = getLightPosition(world);
    const lightDistance = world.dot(shadowClipmap.uShadowDirection);
    const slope = getReceiverSlope(lightPosition, lightDistance).toVar();
    const visibility = float(1).toVar();
    If(softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD), () => {
      visibility.assign(this.resolveSoftSurfaces(uv, softness));
    }).Else(() => {
      const level = getReceiverLevel(viewDistance).toVar();
      const shadow = this.computeHardVisibility(world, depth, level, slope);
      visibility.assign(shadow.x);
      const levelFade = getReceiverLevelFade(viewDistance).toVar();
      If(levelFade.greaterThan(0), () => {
        const nextLevel = level.add(1);
        const nextShadow = this.computeHardVisibility(
          world,
          depth,
          nextLevel,
          slope,
        );
        visibility.assign(mix(visibility, nextShadow.x, levelFade));
      });
    });
    return visibility;
  });

  sampleSunVisibility = Fn<
    [worldPosition: Node<"vec3">, level: Node<"uint">],
    Node<"float">
  >(([worldPosition, level]) => {
    const { filter, staticLayer, dynamicLayer } = this;
    const lightPosition = getLightPosition(worldPosition).toVar();
    const sunDirection = shadowClipmap.uShadowDirection;
    const lightDistance = worldPosition.dot(sunDirection).toVar();
    const visibility = float(1).toVar();
    Loop(
      { start: level, end: uint(SHADOW_LEVEL_COUNT), type: "uint" },
      ({ i: candidateLevel }) => {
        const pageSize = getPageSize(candidateLevel);
        const pagePosition = lightPosition.div(pageSize).toVar();
        const coordinate = getPageCoordinate(pagePosition);
        const page = filter.lookupPage(coordinate, candidateLevel).toVar();
        If(filter.isPageResident(page), () => {
          const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
          const clampedTexel = pageTexel
            .floor()
            .clamp(0, SHADOW_PAGE_TEXELS - 1);
          const texel = uvec2(clampedTexel).toVar();
          const staticSlot = page.x.bitAnd(0xffff).sub(1);
          const dynamicSlot = page.x.shiftRight(16).toVar();
          visibility.assign(
            staticLayer.isTexelLit(staticSlot, texel, lightDistance),
          );
          If(dynamicSlot.greaterThan(0), () => {
            const dynamicIndex = dynamicSlot.sub(1);
            visibility.mulAssign(
              dynamicLayer.isTexelLit(dynamicIndex, texel, lightDistance),
            );
          });
          Break();
        });
      },
    );
    return visibility;
  });

  private resolveSoftSurfaces = Fn<
    [uv: Node<"vec2">, softness: Node<"float">],
    Node<"float">
  >(([uv, softness]) => {
    const pixel = uvec2(uv.mul(screenSize).floor()).toVar();
    const depths: Node<"float">[] = [];
    for (
      let sampleIndex = 0;
      sampleIndex < MAIN_SCENE_PASS_SAMPLES;
      sampleIndex++
    ) {
      const sampleLevel = uint(sampleIndex);
      const sample = textureLoad(this.scene.depth, pixel).level(sampleLevel);
      depths.push(sample.r.toVar());
    }
    let nearestDepth = depths[0];
    let farthestDepth = depths[0];
    for (const depth of depths) {
      nearestDepth = nearestDepth.min(depth);
      farthestDepth = farthestDepth.max(depth);
    }
    const nearDepth = nearestDepth.toVar();
    const farDepth = farthestDepth.toVar();
    const near = this.getReceiver(uv, nearDepth).toVar();
    const far = this.getReceiver(uv, farDepth).toVar();
    const nearViewDistance = near.w;
    const farViewDistance = far.w;
    const middleDepth = nearDepth.add(farDepth).mul(0.5);
    let farCount: Node<"float"> = float(0);
    for (const depth of depths)
      farCount = farCount.add(float(depth.greaterThan(middleDepth)));
    const farCoverage = farCount.div(MAIN_SCENE_PASS_SAMPLES).toVar();
    const nearShadow = this.computeSoftVisibility(
      near,
      nearDepth,
      softness,
    ).toVar();
    const visibility = nearShadow.x.toVar();
    const surfaceGap = farViewDistance.sub(nearViewDistance);
    const splitDistance = nearViewDistance.mul(SURFACE_SPLIT_RATIO);
    const hasFarSurface = surfaceGap.greaterThan(splitDistance);
    const needsFarSurface = hasFarSurface.and(nearShadow.y.greaterThan(0));
    If(needsFarSurface, () => {
      const farShadow = this.computeSoftVisibility(far, farDepth, softness);
      visibility.assign(mix(visibility, farShadow.x, farCoverage));
    });
    return visibility;
  });

  private computeHardVisibility = Fn<
    [
      worldPosition: Node<"vec3">,
      sceneDepth: Node<"float">,
      level: Node<"uint">,
      slope: Node<"vec2">,
    ],
    Node<"vec2">
  >(([worldPosition, sceneDepth, level, slope]) => {
    const shadow = vec2(1, 0).toVar();
    const isReady = this.staticLayer.uIsReady.greaterThan(0);
    If(isReady.and(sceneDepth.lessThan(1)), () => {
      const pageSize = getPageSize(level).toVar();
      const distancePerPage = slope.mul(pageSize).toVar();
      const texelBias = pageSize.div(SHADOW_PAGE_TEXELS).mul(3);
      const slopeBias = distancePerPage.length().div(SHADOW_PAGE_TEXELS);
      const bias = texelBias.add(slopeBias);
      const receiver = getShadowReceiver(worldPosition, pageSize, bias);
      const filtered = this.filter.filterHardShadow(
        receiver,
        distancePerPage,
        level,
      );
      shadow.assign(filtered);
    });
    return shadow;
  });

  private computeSoftVisibility = Fn<
    [
      receiver: Node<"vec4">,
      sceneDepth: Node<"float">,
      softness: Node<"float">,
    ],
    Node<"vec2">
  >(([receiver, sceneDepth, softness]) => {
    const shadow = vec2(1, 0).toVar();
    const isReady = this.staticLayer.uIsReady.greaterThan(0);
    If(isReady.and(sceneDepth.lessThan(1)), () => {
      const viewDistance = receiver.w;
      const texelLevel = getReceiverLevel(viewDistance);
      const level = getDitheredSoftLevel(receiver, softness).toVar();
      const pageSize = getPageSize(level);
      const texelMeters = getPageSize(texelLevel).div(SHADOW_PAGE_TEXELS);
      const bias = texelMeters.mul(3);
      const shadowReceiver = getShadowReceiver(receiver.xyz, pageSize, bias);
      shadow.assign(this.filter.filterSoftShadow(shadowReceiver, level));
    });
    return shadow;
  });
}

// xy -> page position, z -> light distance, w -> depth bias
const getShadowReceiver = Fn<
  [worldPosition: Node<"vec3">, pageSize: Node<"float">, bias: Node<"float">],
  Node<"vec4">
>(([worldPosition, pageSize, bias]) => {
  const lightPosition = getLightPosition(worldPosition);
  const pagePosition = lightPosition.div(pageSize);
  const lightDistance = worldPosition.dot(shadowClipmap.uShadowDirection);
  return vec4(pagePosition, lightDistance, bias);
});

const getReceiverSlope = Fn<
  [lightPosition: Node<"vec2">, lightDistance: Node<"float">],
  Node<"vec2">
>(([lightPosition, lightDistance]) => {
  const lightDx = dFdx(lightPosition);
  const lightDy = dFdy(lightPosition);
  const distanceDx = dFdx(lightDistance);
  const distanceDy = dFdy(lightDistance);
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
});

// noise per shadow texel of the lower level, so the dither stays fixed in the world
const getDitheredSoftLevel = Fn<
  [receiver: Node<"vec4">, softness: Node<"float">],
  Node<"uint">
>(([receiver, softness]) => {
  const softLevel = getSoftReceiverLevel(receiver.w, softness).toVar();
  const flooredLevel = softLevel.floor();
  const lowerLevel = uint(flooredLevel);
  const lightPosition = getLightPosition(receiver.xyz);
  const pageSize = getPageSize(lowerLevel);
  const texelSize = pageSize.div(SHADOW_PAGE_TEXELS);
  const texelPosition = lightPosition.div(texelSize);
  const noiseTexel = getPageCoordinate(texelPosition).mod(NOISE_SIZE);
  const noise = texture(assets.resources.noise).load(noiseTexel).b;
  const ditheredLevel = softLevel.add(noise).floor();
  return uint(ditheredLevel.min(SHADOW_LEVEL_COUNT - 1));
});
