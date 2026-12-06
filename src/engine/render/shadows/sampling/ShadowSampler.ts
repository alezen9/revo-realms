import type { Node, UniformNode } from "three/webgpu";
import {
  Break,
  dFdx,
  dFdy,
  float,
  Fn,
  getViewPosition,
  If,
  interleavedGradientNoise,
  Loop,
  mix,
  screenCoordinate,
  screenSize,
  textureLoad,
  uint,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import {
  MAIN_SCENE_PASS_SAMPLES,
  type MainScenePass,
} from "../../passes/MainScenePass";
import {
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getReceiverLevel,
  getReceiverLevelFade,
  getSoftReceiverLevel,
  type ShadowClipmap,
} from "../pages/ShadowClipmap";
import type { ShadowPages } from "../pages/ShadowPages";
import type { ShadowPool } from "../raster/ShadowPool";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_SOFT_RECEIVER_THRESHOLD,
} from "../shadowConfig";
import {
  filterShadow,
  lookupShadowPage,
  type ShadowFilter,
  type ShadowSources,
} from "./shadowFilter";

type FloatNode = Node<"float">;
type Vec2Node = Node<"vec2">;

const MAX_RECEIVER_SLOPE = 4;
const SURFACE_SPLIT_RATIO = 0.01;
const MIN_DETERMINANT = 1e-12;

const getReceiverSlope = Fn<
  [lightPosition: Vec2Node, lightDistance: FloatNode],
  Vec2Node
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

const getPointVisibility = Fn<
  [
    pool: ShadowPool,
    slot: Node<"uint">,
    texel: Node<"uvec2">,
    lightDistance: FloatNode,
  ],
  FloatNode
>(([pool, slot, texel, lightDistance]) => {
  const depthRange = pool.maximumDistance.sub(pool.minimumDistance);
  const pointDepth = lightDistance
    .sub(pool.minimumDistance)
    .div(depthRange)
    .min(1);
  const storedDepth = pool.loadDepth(slot, texel);
  return float(pointDepth.lessThanEqual(storedDepth));
});

const getDitheredSoftLevel = Fn<
  [viewDistance: FloatNode, softness: FloatNode],
  Node<"uint">
>(([viewDistance, softness]) => {
  const softLevel = getSoftReceiverLevel(viewDistance, softness);
  const noise = interleavedGradientNoise(screenCoordinate.xy);
  const ditheredLevel = softLevel.add(noise).floor();
  return uint(ditheredLevel.min(SHADOW_LEVEL_COUNT - 1));
});

export class ShadowSampler {
  readonly filter: ShadowFilter;
  private readonly sources: ShadowSources;

  constructor(
    private readonly clipmap: ShadowClipmap,
    pages: ShadowPages,
    private readonly scene: MainScenePass,
    staticPool: ShadowPool,
    dynamicPool: ShadowPool,
    maxSoftness: UniformNode<"float", number>,
  ) {
    this.sources = { pages, staticPool, dynamicPool };
    this.filter = { lightSize: uniform(0.02), maxSoftness };
  }

  getSurfaceClipmapIndex = Fn<
    [uv: Vec2Node, viewDistance: FloatNode],
    Node<"uint">
  >(([uv, viewDistance]) => {
    const softness = this.getSoftness(uv).toVar();
    const isSoftReceiver = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
    return isSoftReceiver.select(
      getDitheredSoftLevel(viewDistance, softness),
      getReceiverLevel(viewDistance),
    );
  });

  resolveVisibility = Fn<
    [
      uv: Vec2Node,
      depth: FloatNode,
      worldPosition: Node<"vec3">,
      viewDistance: FloatNode,
    ],
    FloatNode
  >(([uv, depth, worldPosition, viewDistance]) => {
    const receiverViewDistance = viewDistance.toVar();
    const softness = this.getSoftness(uv).toVar();
    const lightPosition = getLightPosition(
      worldPosition,
      this.clipmap.lightBasis,
    );
    const lightDistance = worldPosition.dot(this.clipmap.sunDirection);
    const receiverSlope = getReceiverSlope(
      lightPosition,
      lightDistance,
    ).toVar();
    const visibility = float(1).toVar();
    If(softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD), () => {
      visibility.assign(this.resolveSoftSurfaces(uv, softness));
    }).Else(() => {
      const receiverLevel = getReceiverLevel(receiverViewDistance).toVar();
      const shadow = this.computeVisibility(
        worldPosition,
        depth,
        receiverLevel,
        receiverLevel,
        receiverSlope,
        { isSoftReceiver: false },
      );
      visibility.assign(shadow.x);
      const levelFade = getReceiverLevelFade(receiverViewDistance).toVar();
      If(levelFade.greaterThan(0), () => {
        const nextLevel = receiverLevel.add(1).toVar();
        const nextShadow = this.computeVisibility(
          worldPosition,
          depth,
          nextLevel,
          nextLevel,
          receiverSlope,
          { isSoftReceiver: false },
        );
        visibility.assign(mix(visibility, nextShadow.x, levelFade));
      });
    });
    return visibility;
  });

  private resolveSoftSurfaces = Fn<
    [uv: Vec2Node, softness: FloatNode],
    Node<"float">
  >(([uv, softness]) => {
    const pixel = uvec2(uv.mul(screenSize).floor()).toVar();
    const depths: FloatNode[] = [];
    for (
      let sampleIndex = 0;
      sampleIndex < MAIN_SCENE_PASS_SAMPLES;
      sampleIndex++
    ) {
      const sample = textureLoad(this.scene.depth, pixel).level(
        uint(sampleIndex),
      );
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
    const near = this.reconstructReceiver(uv, nearDepth).toVar();
    const far = this.reconstructReceiver(uv, farDepth).toVar();
    const nearViewDistance = near.w;
    const farViewDistance = far.w;
    const middleDepth = nearDepth.add(farDepth).mul(0.5);
    let farCount: FloatNode = float(0);
    for (const depth of depths)
      farCount = farCount.add(float(depth.greaterThan(middleDepth)));
    const farCoverage = farCount.div(MAIN_SCENE_PASS_SAMPLES).toVar();
    const nearShadow = this.computeVisibility(
      near.xyz,
      nearDepth,
      getReceiverLevel(nearViewDistance),
      getDitheredSoftLevel(nearViewDistance, softness),
      vec2(0),
      { isSoftReceiver: true },
    ).toVar();
    const visibility = nearShadow.x.toVar();
    const surfaceGap = farViewDistance.sub(nearViewDistance);
    const hasFarSurface = surfaceGap.greaterThan(
      nearViewDistance.mul(SURFACE_SPLIT_RATIO),
    );
    const needsFarSurface = hasFarSurface.and(nearShadow.y.greaterThan(0));
    If(needsFarSurface, () => {
      const farShadow = this.computeVisibility(
        far.xyz,
        farDepth,
        getReceiverLevel(farViewDistance),
        getDitheredSoftLevel(farViewDistance, softness),
        vec2(0),
        { isSoftReceiver: true },
      );
      visibility.assign(mix(visibility, farShadow.x, farCoverage));
    });
    return visibility;
  });

  getReceiver(uv: Vec2Node) {
    const depth = this.scene.depth.sample(uv).r.toVar();
    const receiver = this.reconstructReceiver(uv, depth).toVar();
    return { depth, worldPosition: receiver.xyz, viewDistance: receiver.w };
  }

  private reconstructReceiver = Fn<
    [uv: Vec2Node, depth: FloatNode],
    Node<"vec4">
  >(([uv, depth]) => {
    const viewPosition = getViewPosition(
      uv,
      depth,
      this.clipmap.projectionMatrixInverse,
    );
    const worldPosition = this.clipmap.cameraWorldMatrix.mul(
      vec4(viewPosition, 1),
    ).xyz;
    return vec4(worldPosition, viewPosition.length());
  });

  getSoftness = Fn<[uv: Vec2Node], Node<"float">>(([uv]) => {
    return this.scene.softShadow.sample(uv).r;
  });

  sampleSunVisibility = Fn<
    [worldPosition: Node<"vec3">, level: Node<"uint">],
    Node<"float">
  >(([worldPosition, level]) => {
    const lightPosition = getLightPosition(
      worldPosition,
      this.clipmap.lightBasis,
    ).toVar();
    const lightDistance = worldPosition.dot(this.clipmap.sunDirection).toVar();
    const visibility = float(1).toVar();
    Loop(
      { start: level, end: uint(SHADOW_LEVEL_COUNT), type: "uint" },
      ({ i: candidateLevel }) => {
        const pagePosition = lightPosition.div(getPageSize(candidateLevel));
        const pageCoordinate = getPageCoordinate(pagePosition);
        const page = lookupShadowPage(
          this.sources.pages,
          pageCoordinate,
          candidateLevel,
        );
        If(page.isResident, () => {
          const pageTexel = pagePosition
            .fract()
            .mul(SHADOW_PAGE_TEXELS)
            .floor();
          const texel = uvec2(pageTexel.clamp(0, SHADOW_PAGE_TEXELS - 1));
          visibility.assign(
            getPointVisibility(
              this.sources.staticPool,
              page.slot,
              texel,
              lightDistance,
            ),
          );
          If(page.hasDynamic, () => {
            visibility.mulAssign(
              getPointVisibility(
                this.sources.dynamicPool,
                page.dynamicSlot,
                texel,
                lightDistance,
              ),
            );
          });
          Break();
        });
      },
    );
    return visibility;
  });

  private computeVisibility = Fn<
    [
      worldPosition: Node<"vec3">,
      sceneDepth: FloatNode,
      texelLevel: Node<"uint">,
      clipmapIndex: Node<"uint">,
      slope: Vec2Node,
      options: { isSoftReceiver: boolean },
    ],
    Vec2Node
  >(([worldPosition, sceneDepth, texelLevel, clipmapIndex, slope, options]) => {
    const shadow = vec2(1, 0).toVar();
    const isReady = this.sources.staticPool.isReady.greaterThan(0);
    If(isReady.and(sceneDepth.lessThan(1)), () => {
      const pageSize = getPageSize(clipmapIndex).toVar();
      const lightPosition = getLightPosition(
        worldPosition,
        this.clipmap.lightBasis,
      );
      const receiver = {
        pagePosition: lightPosition.div(pageSize).toVar(),
        lightDistance: worldPosition.dot(this.clipmap.sunDirection).toVar(),
        texelMeters: getPageSize(texelLevel).div(SHADOW_PAGE_TEXELS).toVar(),
        distancePerPage: slope.mul(pageSize).toVar(),
      };
      shadow.assign(
        filterShadow(
          this.sources,
          this.filter,
          receiver,
          clipmapIndex,
          options,
        ),
      );
    });
    return shadow;
  });
}
