import type { Node } from "three/webgpu";
import {
  Break,
  float,
  Fn,
  If,
  Loop,
  mix,
  screenSize,
  texture,
  textureLoad,
  uint,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { assets } from "../../../assets/Assets";
import {
  MAIN_SCENE_PASS_SAMPLES,
  type MainScenePass,
} from "../../passes/MainScenePass";
import type { ShadowPageCache } from "../pages/ShadowPageCache";
import {
  getBlendedReceiverLevel,
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getReceiverLevel,
  getSoftReceiverLevel,
  shadowClipmap,
} from "../pages/ShadowClipmap";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_PAGE_TEXELS,
  SHADOW_SOFT_RECEIVER_THRESHOLD,
} from "../shadowConfig";
import { getReceiver } from "./shadowReceiver";
import type { ShadowFilter } from "./ShadowFilter";
import { isPageResident } from "./shadowDepth";

const SURFACE_SPLIT_RATIO = 0.01;
const NOISE_SIZE = 512;

export class ShadowSampler {
  constructor(
    private readonly scene: MainScenePass,
    readonly filter: ShadowFilter,
    private readonly staticLayer: ShadowPageCache,
  ) {}

  sampleDepth = Fn<[uv: Node<"vec2">], Node<"float">>(
    ([uv]) => this.scene.depth.sample(uv).r,
  );

  readonly getReceiver = getReceiver;

  getSoftness = Fn<[uv: Node<"vec2">], Node<"float">>(
    ([uv]) => this.scene.softShadow.sample(uv).level(float(0)).r,
  );

  getSurfaceLevel = Fn<
    [uv: Node<"vec2">, receiver: Node<"vec4">],
    Node<"uint">
  >(([uv, receiver]) => {
    const softness = this.getSoftness(uv).toVar();
    const isSoftReceiver = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
    const softLevel = getDitheredSoftLevel(receiver, softness);
    const receiverLevel = uint(getBlendedReceiverLevel(receiver.w).round());
    return isSoftReceiver.select(softLevel, receiverLevel);
  });

  // x -> visibility
  // y -> blocker gap in meters
  resolveVisibility = Fn<
    [
      uv: Node<"vec2">,
      depth: Node<"float">,
      receiver: Node<"vec4">,
      slope: Node<"vec2">,
    ],
    Node<"vec2">
  >(([uv, depth, receiver, slope]) => {
    const softness = this.getSoftness(uv).toVar();
    const isSoftReceiver = softness.greaterThan(SHADOW_SOFT_RECEIVER_THRESHOLD);
    return isSoftReceiver.select(
      this.resolveSoftSurfaces(uv, softness),
      this.resolveHardSurfaces(receiver, depth, slope),
    );
  });

  sampleSunVisibility = Fn<
    [worldPosition: Node<"vec3">, level: Node<"uint">],
    Node<"float">
  >(([worldPosition, level]) => {
    const { filter, staticLayer } = this;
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
        If(isPageResident(page), () => {
          const pageTexel = pagePosition.fract().mul(SHADOW_PAGE_TEXELS);
          const clampedTexel = pageTexel
            .floor()
            .clamp(0, SHADOW_PAGE_TEXELS - 1);
          const texel = uvec2(clampedTexel).toVar();
          visibility.assign(
            staticLayer.isTexelLit(page.sub(1), texel, lightDistance),
          );
          Break();
        });
      },
    );
    return visibility;
  });

  // x -> visibility
  // y -> blocker gap in meters
  private resolveHardSurfaces = Fn<
    [receiver: Node<"vec4">, depth: Node<"float">, slope: Node<"vec2">],
    Node<"vec2">
  >(([receiver, depth, slope]) => {
    const { computeHardVisibility } = this;
    const world = receiver.xyz;
    const receiverLevel = getBlendedReceiverLevel(receiver.w).toVar();
    const level = uint(receiverLevel).toVar();
    const shadow = computeHardVisibility(world, depth, level, slope).toVar();
    const visibility = shadow.x.toVar();
    const fade = receiverLevel.fract().toVar();
    If(fade.greaterThan(0), () => {
      const next = computeHardVisibility(world, depth, level.add(1), slope);
      visibility.assign(mix(visibility, next.x, fade));
    });
    return vec2(visibility, shadow.y);
  });

  // x -> visibility
  // y -> blocker gap in meters
  private resolveSoftSurfaces = Fn<
    [uv: Node<"vec2">, softness: Node<"float">],
    Node<"vec2">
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
    return vec2(visibility, nearShadow.z);
  });

  // x -> visibility
  // y -> blocker gap in meters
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
      const filtered = this.filter
        .filterSharpShadow(receiver, distancePerPage, level)
        .toVar();
      shadow.assign(vec2(filtered.x, filtered.z));
    });
    return shadow;
  });

  // x -> visibility
  // y -> 1 when the page has casters
  // z -> blocker gap in meters
  private computeSoftVisibility = Fn<
    [
      receiver: Node<"vec4">,
      sceneDepth: Node<"float">,
      softness: Node<"float">,
    ],
    Node<"vec3">
  >(([receiver, sceneDepth, softness]) => {
    const shadow = vec3(1, 0, 0).toVar();
    const isReady = this.staticLayer.uIsReady.greaterThan(0);
    If(isReady.and(sceneDepth.lessThan(1)), () => {
      const viewDistance = receiver.w;
      const texelLevel = getReceiverLevel(viewDistance);
      const level = getDitheredSoftLevel(receiver, softness).toVar();
      const pageSize = getPageSize(level);
      const texelMeters = getPageSize(texelLevel).div(SHADOW_PAGE_TEXELS);
      const bias = texelMeters.mul(3);
      const shadowReceiver = getShadowReceiver(receiver.xyz, pageSize, bias);
      const slope = vec2(0);
      const filtered = this.filter.filterSharpShadow(
        shadowReceiver,
        slope,
        level,
      );
      shadow.assign(filtered.xyz);
    });
    return shadow;
  });
}

// xy -> page position
// z -> light distance
// w -> depth bias
const getShadowReceiver = Fn<
  [worldPosition: Node<"vec3">, pageSize: Node<"float">, bias: Node<"float">],
  Node<"vec4">
>(([worldPosition, pageSize, bias]) => {
  const lightPosition = getLightPosition(worldPosition);
  const pagePosition = lightPosition.div(pageSize);
  const lightDistance = worldPosition.dot(shadowClipmap.uShadowDirection);
  return vec4(pagePosition, lightDistance, bias);
});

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
