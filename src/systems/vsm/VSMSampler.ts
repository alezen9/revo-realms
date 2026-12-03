import type { Node } from "three/webgpu";
import {
  bool,
  Break,
  cos,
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
  sin,
  textureLoad,
  uint,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import {
  SCENE_PASS_SAMPLES,
  type ScenePass,
} from "../rendering/passes/ScenePass";
import type { VSMContext } from "./VSMContext";
import type { VSMDepthPool } from "./VSMDepthPool";
import {
  VSM_LEVEL_COUNT,
  VSM_PAGE_TEXELS,
  VSM_SOFT_RECEIVER_THRESHOLD,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageSize,
  getPageTag,
  getReceiverLevel,
  getSoftReceiverLevel,
} from "./VSMMath";

type FloatNode = Node<"float">;
type Vec2Node = Node<"vec2">;

type Receiver = {
  lightDistance: FloatNode;
  texelMeters: FloatNode;
  distancePerPage: Vec2Node;
};

type PageLookup = {
  coordinate: Node<"uvec2">;
  slot: Node<"uint">;
  isResident: Node<"bool">;
  hasDynamic: Node<"bool">;
  dynamicSlot: Node<"uint">;
  hasCasters: Node<"bool">;
};

const PENUMBRA_TAP_COUNT = 8;
const TENT_RADIUS_TEXELS = 0.51;
const SOFT_TAP_DIRECTIONS = [
  vec2(-0.5, -0.5),
  vec2(0.5, -0.5),
  vec2(-0.5, 0.5),
  vec2(0.5, 0.5),
];
const BLOCKER_DIRECTIONS = [
  vec2(0, 0),
  vec2(-1, -1),
  vec2(1, -1),
  vec2(-1, 1),
  vec2(1, 1),
];
const MAX_RECEIVER_SLOPE = 4;
const GOLDEN_ANGLE = 2.399963;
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
    pool: VSMDepthPool,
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
  return uint(ditheredLevel.min(VSM_LEVEL_COUNT - 1));
});

export class VSMSampler {
  readonly filter = {
    lightSize: uniform(0.02),
    maxSoftness: uniform(4.5),
  };
  private context: VSMContext;
  private scene: ScenePass;
  private staticPool: VSMDepthPool;
  private dynamicPool: VSMDepthPool;

  constructor(
    context: VSMContext,
    scene: ScenePass,
    staticPool: VSMDepthPool,
    dynamicPool: VSMDepthPool,
  ) {
    this.context = context;
    this.scene = scene;
    this.staticPool = staticPool;
    this.dynamicPool = dynamicPool;
  }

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
    const visibility = float(1).toVar();
    If(softness.greaterThan(VSM_SOFT_RECEIVER_THRESHOLD), () => {
      visibility.assign(this.resolveSoftSurfaces(uv, softness));
    }).Else(() => {
      const shadow = this.computeVisibility(
        worldPosition,
        depth,
        receiverViewDistance,
        getReceiverLevel(receiverViewDistance),
        { isSoftReceiver: false },
      );
      visibility.assign(shadow.x);
    });
    return visibility;
  });

  private resolveSoftSurfaces = Fn<
    [uv: Vec2Node, softness: FloatNode],
    Node<"float">
  >(([uv, softness]) => {
    const pixel = uvec2(uv.mul(screenSize).floor()).toVar();
    const depths: FloatNode[] = [];
    for (let sampleIndex = 0; sampleIndex < SCENE_PASS_SAMPLES; sampleIndex++) {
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
    const farCoverage = farCount.div(SCENE_PASS_SAMPLES).toVar();
    const nearShadow = this.computeVisibility(
      near.xyz,
      nearDepth,
      nearViewDistance,
      getDitheredSoftLevel(nearViewDistance, softness),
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
        farViewDistance,
        getDitheredSoftLevel(farViewDistance, softness),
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
      this.context.projectionMatrixInverse,
    );
    const worldPosition = this.context.cameraWorldMatrix.mul(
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
      this.context.lightBasis,
    ).toVar();
    const lightDistance = worldPosition.dot(this.context.sunDirection).toVar();
    const visibility = float(1).toVar();
    Loop(
      { start: level, end: uint(VSM_LEVEL_COUNT), type: "uint" },
      ({ i: candidateLevel }) => {
        const pagePosition = lightPosition.div(getPageSize(candidateLevel));
        const pageCoordinate = getPageCoordinate(pagePosition);
        const page = this.lookupPage(pageCoordinate, candidateLevel);
        If(page.isResident, () => {
          const pageTexel = pagePosition.fract().mul(VSM_PAGE_TEXELS).floor();
          const texel = uvec2(pageTexel.clamp(0, VSM_PAGE_TEXELS - 1));
          visibility.assign(
            getPointVisibility(
              this.staticPool,
              page.slot,
              texel,
              lightDistance,
            ),
          );
          If(page.hasDynamic, () => {
            visibility.mulAssign(
              getPointVisibility(
                this.dynamicPool,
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
      viewDistance: FloatNode,
      receiverLevel: Node<"uint">,
      options: { isSoftReceiver: boolean },
    ],
    Vec2Node
  >(([worldPosition, sceneDepth, viewDistance, receiverLevel, options]) => {
    const { isSoftReceiver } = options;
    const { sunDirection } = this.context;
    const level = receiverLevel.toVar();
    const pageSize = getPageSize(level).toVar();
    const lightPosition = getLightPosition(
      worldPosition,
      this.context.lightBasis,
    ).toVar();
    const pagePosition = lightPosition.div(pageSize).toVar();
    const lightDistance = worldPosition.dot(sunDirection).toVar();
    let distancePerPage: Vec2Node = vec2(0);
    if (!isSoftReceiver)
      distancePerPage = getReceiverSlope(lightPosition, lightDistance).mul(
        pageSize,
      );
    const receiverPageSize = getPageSize(getReceiverLevel(viewDistance));
    const receiver = {
      lightDistance,
      texelMeters: receiverPageSize.div(VSM_PAGE_TEXELS).toVar(),
      distancePerPage: distancePerPage.toVar(),
    };
    const isShadowReady = this.staticPool.isReady.greaterThan(0);
    const isSurface = sceneDepth.lessThan(1);
    const isInside = isShadowReady.and(isSurface);
    const visibility = float(1).toVar();
    const hasCasters = bool(false).toVar();
    If(isInside, () => {
      const centerPage = this.lookupPage(
        getPageCoordinate(pagePosition),
        level,
      );
      const visibilitySum = float(0).toVar();
      const weight = float(0).toVar();
      const pageTexelPosition = pagePosition.fract().mul(VSM_PAGE_TEXELS);
      const tentOrigin = pageTexelPosition.sub(1).floor();
      const tentMinimum = tentOrigin.x.min(tentOrigin.y);
      const tentMaximum = tentOrigin.x.max(tentOrigin.y);
      const isTentInsidePage = tentMinimum
        .greaterThanEqual(0)
        .and(tentMaximum.lessThanEqual(VSM_PAGE_TEXELS - 3));
      const isTentAvailable = isTentInsidePage
        .and(centerPage.isResident)
        .toVar();
      if (isSoftReceiver) {
        hasCasters.assign(centerPage.hasCasters);
        const isTentNeeded = isTentAvailable.and(centerPage.hasCasters);
        const isTentUnavailable = isTentAvailable.not();
        If(isTentNeeded, () => {
          visibilitySum.assign(
            this.sampleTent(pagePosition, centerPage, receiver),
          );
          weight.assign(1);
        }).ElseIf(isTentUnavailable, () => {
          for (const direction of SOFT_TAP_DIRECTIONS) {
            const tap = this.sampleTap(
              pagePosition,
              direction.div(VSM_PAGE_TEXELS),
              level,
              centerPage,
              receiver,
            ).toVar();
            visibilitySum.addAssign(tap.x);
            weight.addAssign(tap.y);
          }
        });
      } else {
        const radius = this.computePenumbraTexels(
          pagePosition,
          centerPage,
          receiver,
        );
        const isSharpPenumbra = radius.lessThanEqual(TENT_RADIUS_TEXELS);
        If(isTentAvailable.and(isSharpPenumbra), () => {
          visibilitySum.assign(
            this.sampleTent(pagePosition, centerPage, receiver),
          );
          weight.assign(1);
        }).Else(() => {
          const pixelNoise = interleavedGradientNoise(screenCoordinate.xy);
          const rotation = pixelNoise.mul(Math.PI * 2);
          const rotationCos = cos(rotation);
          const rotationSin = sin(rotation);
          for (let tapIndex = 0; tapIndex < PENUMBRA_TAP_COUNT; tapIndex++) {
            const tapAngle = tapIndex * GOLDEN_ANGLE;
            const tapCos = Math.cos(tapAngle);
            const tapSin = Math.sin(tapAngle);
            const cosineAxis = vec2(tapCos, tapSin).mul(rotationCos);
            const sineAxis = vec2(-tapSin, tapCos).mul(rotationSin);
            const direction = cosineAxis.add(sineAxis);
            const tapRatio = Math.sqrt((tapIndex + 0.5) / PENUMBRA_TAP_COUNT);
            const tapDistance = radius.mul(tapRatio);
            const offset = direction.mul(tapDistance);
            const tap = this.sampleTap(
              pagePosition,
              offset.div(VSM_PAGE_TEXELS),
              level,
              centerPage,
              receiver,
            ).toVar();
            visibilitySum.addAssign(tap.x);
            weight.addAssign(tap.y);
          }
        });
      }
      If(weight.greaterThan(0), () => {
        visibility.assign(visibilitySum.div(weight));
      });
    });
    return vec2(visibility, float(hasCasters));
  });

  private lookupPage(
    pageCoordinate: Node<"uvec2">,
    level: Node<"uint">,
  ): PageLookup {
    const page = this.context.resolvePage(
      getPageKey(level, pageCoordinate),
      getPageTag(pageCoordinate),
    );
    const slot = page.slot.toVar();
    const isResident = page.isResident.toVar();
    const hasDynamic = page.hasDynamic.toVar();
    const dynamicSlot = page.dynamicSlot.toVar();
    return {
      coordinate: pageCoordinate.toVar(),
      slot,
      isResident,
      hasDynamic,
      dynamicSlot,
      hasCasters: this.hasPageCasters(
        slot,
        dynamicSlot,
        isResident,
        hasDynamic,
      ),
    };
  }

  private hasPageCasters = Fn<
    [
      slot: Node<"uint">,
      dynamicSlot: Node<"uint">,
      isResident: Node<"bool">,
      hasDynamic: Node<"bool">,
    ],
    Node<"bool">
  >(([slot, dynamicSlot, isResident, hasDynamic]) => {
    const hasStaticCasters = this.staticPool.hasCasters(slot);
    const hasDynamicCasters = hasDynamic.and(
      this.dynamicPool.hasCasters(dynamicSlot),
    );
    return isResident.not().or(hasStaticCasters).or(hasDynamicCasters);
  });

  private sampleTap = Fn<
    [
      pagePosition: Vec2Node,
      pageOffset: Vec2Node,
      level: Node<"uint">,
      centerPage: PageLookup,
      receiver: Receiver,
    ],
    Vec2Node
  >(([pagePosition, pageOffset, level, centerPage, receiver]) => {
    const halfTexel = 0.5 / VSM_PAGE_TEXELS;
    const tapPosition = pagePosition.add(pageOffset).toVar();
    const pageCoordinate = getPageCoordinate(tapPosition).toVar();
    const slot = centerPage.slot.toVar();
    const isResident = centerPage.isResident.toVar();
    const hasDynamic = centerPage.hasDynamic.toVar();
    const dynamicSlot = centerPage.dynamicSlot.toVar();
    const isOtherPageX = pageCoordinate.x.notEqual(centerPage.coordinate.x);
    const isOtherPageY = pageCoordinate.y.notEqual(centerPage.coordinate.y);
    If(isOtherPageX.or(isOtherPageY), () => {
      const page = this.context.resolvePage(
        getPageKey(level, pageCoordinate),
        getPageTag(pageCoordinate),
      );
      slot.assign(page.slot);
      isResident.assign(page.isResident);
      hasDynamic.assign(page.hasDynamic);
      dynamicSlot.assign(page.dynamicSlot);
    });
    const pageUv = tapPosition.fract().clamp(halfTexel, 1 - halfTexel);
    const visibility = this.sampleDepth(
      this.staticPool,
      slot,
      pageUv,
      pageOffset,
      receiver,
    ).toVar();
    If(hasDynamic, () => {
      visibility.mulAssign(
        this.sampleDepth(
          this.dynamicPool,
          dynamicSlot,
          pageUv,
          pageOffset,
          receiver,
        ),
      );
    });
    const weight = float(isResident);
    return vec2(visibility.mul(weight), weight);
  });

  private computePenumbraTexels = Fn<
    [pagePosition: Vec2Node, centerPage: PageLookup, receiver: Receiver],
    FloatNode
  >(([pagePosition, centerPage, receiver]) => {
    const pageUv = pagePosition.fract();
    const distanceSum = float(0).toVar();
    const count = float(0).toVar();
    If(centerPage.isResident, () => {
      const blockers = this.searchBlockers(
        this.staticPool,
        centerPage.slot,
        pageUv,
        receiver,
      ).toVar();
      distanceSum.addAssign(blockers.x);
      count.addAssign(blockers.y);
    });
    If(centerPage.hasDynamic, () => {
      const blockers = this.searchBlockers(
        this.dynamicPool,
        centerPage.dynamicSlot,
        pageUv,
        receiver,
      ).toVar();
      distanceSum.addAssign(blockers.x);
      count.addAssign(blockers.y);
    });
    const { filter } = this;
    const rayDistance = distanceSum.div(count.max(1));
    const penumbraMeters = rayDistance.mul(filter.lightSize);
    const penumbraTexels = penumbraMeters.div(receiver.texelMeters);
    return penumbraTexels.min(filter.maxSoftness).toVar();
  });

  private searchBlockers = Fn<
    [
      layer: VSMDepthPool,
      slot: Node<"uint">,
      pageUv: Vec2Node,
      receiver: Receiver,
    ],
    Vec2Node
  >(([layer, slot, pageUv, receiver]) => {
    const minimumBlockerDistance = this.getReceiverBias(layer, receiver).mul(2);
    const depthRange = layer.maximumDistance.sub(layer.minimumDistance);
    let distanceSum: FloatNode = float(0);
    let count: FloatNode = float(0);
    for (const direction of BLOCKER_DIRECTIONS) {
      const texelOffset = direction.mul(this.filter.maxSoftness);
      const texelPosition = pageUv.mul(VSM_PAGE_TEXELS).add(texelOffset);
      const texel = uvec2(texelPosition.clamp(0, VSM_PAGE_TEXELS - 1));
      const depth = layer.loadDepth(slot, texel);
      const casterDistance = depth.mul(depthRange).add(layer.minimumDistance);
      const pageOffset = texelOffset.div(VSM_PAGE_TEXELS);
      const receiverDistance = this.getReceiverDistance(receiver, pageOffset);
      const blockerDistance = receiverDistance.sub(casterDistance);
      const isBlocker = float(
        depth
          .lessThan(1)
          .and(blockerDistance.greaterThan(minimumBlockerDistance)),
      );
      distanceSum = distanceSum.add(blockerDistance.mul(isBlocker));
      count = count.add(isBlocker);
    }
    return vec2(distanceSum, count);
  });

  private sampleDepth = Fn<
    [
      layer: VSMDepthPool,
      slot: Node<"uint">,
      pageUv: Vec2Node,
      pageOffset: Vec2Node,
      receiver: Receiver,
    ],
    FloatNode
  >(([layer, slot, pageUv, pageOffset, receiver]) => {
    const receiverDistance = this.getReceiverDistance(receiver, pageOffset);
    const receiverBias = this.getReceiverBias(layer, receiver);
    const depthRange = layer.maximumDistance.sub(layer.minimumDistance);
    const biasedDistance = receiverDistance.sub(receiverBias);
    const receiverDepth = biasedDistance
      .sub(layer.minimumDistance)
      .div(depthRange);
    return layer.compareDepth(slot, pageUv, receiverDepth);
  });

  private sampleTent = Fn<
    [pagePosition: Vec2Node, centerPage: PageLookup, receiver: Receiver],
    FloatNode
  >(([pagePosition, centerPage, receiver]) => {
    const pageUv = pagePosition.fract().toVar();
    const visibility = this.sampleLayerTent(
      this.staticPool,
      centerPage.slot,
      pageUv,
      receiver,
    ).toVar();
    If(centerPage.hasDynamic, () => {
      visibility.mulAssign(
        this.sampleLayerTent(
          this.dynamicPool,
          centerPage.dynamicSlot,
          pageUv,
          receiver,
        ),
      );
    });
    return visibility;
  });

  private sampleLayerTent = Fn<
    [
      pool: VSMDepthPool,
      slot: Node<"uint">,
      pageUv: Vec2Node,
      receiver: Receiver,
    ],
    FloatNode
  >(([pool, slot, pageUv, receiver]) => {
    const receiverBias = this.getReceiverBias(pool, receiver);
    const depthRange = pool.maximumDistance.sub(pool.minimumDistance);
    const biasedDistance = receiver.lightDistance.sub(receiverBias);
    const receiverDepth = biasedDistance
      .sub(pool.minimumDistance)
      .div(depthRange);
    const depthSlope = receiver.distancePerPage.div(depthRange);
    return pool.compareDepthTent(slot, pageUv, receiverDepth, depthSlope);
  });

  private getReceiverDistance = Fn<
    [receiver: Receiver, pageOffset: Vec2Node],
    FloatNode
  >(([receiver, pageOffset]) => {
    return receiver.lightDistance.add(receiver.distancePerPage.dot(pageOffset));
  });

  private getReceiverBias = Fn<
    [layer: VSMDepthPool, receiver: Receiver],
    FloatNode
  >(([layer, receiver]) => {
    const texelBias = receiver.texelMeters.mul(layer.depthBiasTexels);
    const slopeBias = receiver.distancePerPage.length().div(VSM_PAGE_TEXELS);
    return texelBias.add(slopeBias);
  });
}
