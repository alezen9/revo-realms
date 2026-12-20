import type { Node, UniformNode } from "three/webgpu";
import {
  Fn,
  If,
  float,
  mix,
  screenUV,
  step,
  uint,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import {
  getBlendedReceiverLevel,
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getWindowCenter,
  isPageInWindow,
  shadowClipmap,
} from "./pages/ShadowClipmap";
import type { ShadowPageCache } from "./pages/ShadowPageCache";
import { getReceiverSlope, type ShadowSampler } from "./sampling/ShadowSampler";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_MAX_PENUMBRA_METERS,
  SHADOW_MIN_TEXEL_METERS,
  SHADOW_PAGE_TEXELS,
} from "./shadowConfig";

export const isShadowDebugView = (view: string) =>
  view === "Shadow" || view === "Shadow softness" || view === "Pages";

const pagesDebug = Fn<
  [sampler: ShadowSampler, cache: ShadowPageCache],
  Node<"vec4">
>(([sampler, cache]) => {
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const level = uint(getBlendedReceiverLevel(receiver.w)).toVar();
  const lightPosition = getLightPosition(receiver.xyz);
  const pagePosition = lightPosition.div(getPageSize(level)).toVar();
  const pageCoordinate = getPageCoordinate(pagePosition).toVar();
  const windowCenter = getWindowCenter(level);
  const slot = cache.lookupPage(pageCoordinate, level);
  const isInWindow = isPageInWindow(pageCoordinate, windowCenter);
  const isResident = slot.greaterThan(0).and(isInWindow);
  const pageUv = pagePosition.fract();
  const edgeDistance = pageUv.min(float(1).sub(pageUv));
  const pageColor = vec3(0.37, 0.61, 0.83)
    .mul(float(level))
    .fract()
    .mul(0.6)
    .add(0.3);
  const outline = step(edgeDistance.x.min(edgeDistance.y), 0.025).mul(0.7);
  const residentColor = mix(pageColor, vec3(1), outline);
  const color = isResident.select(residentColor, vec3(1, 0, 0));
  return vec4(depth.lessThan(1).select(color, vec3(0)), 1);
});

const shadowDebug = Fn<[sampler: ShadowSampler], Node<"vec2">>(([sampler]) => {
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const slope = getReceiverSlope(receiver.xyz).toVar();
  const shadow = vec2(1, 0).toVar();
  If(depth.lessThan(1), () => {
    shadow.assign(sampler.resolveVisibility(receiver, slope));
  });
  return shadow;
});

export const createShadowDebugOutputs = (
  sampler: ShadowSampler,
  cache: ShadowPageCache,
) => {
  const shadow = shadowDebug(sampler);
  return {
    Pages: pagesDebug(sampler, cache),
    Shadow: vec4(vec3(shadow.x), 1),
    "Shadow softness": vec4(vec3(shadow.y.div(SHADOW_MAX_PENUMBRA_METERS)), 1),
  };
};

export const createShadowDebugLegends = (): Record<string, string> => {
  const widths: string[] = [];
  for (
    let clipmapIndex = 0;
    clipmapIndex < SHADOW_LEVEL_COUNT;
    clipmapIndex++
  ) {
    const width =
      SHADOW_MIN_TEXEL_METERS * SHADOW_PAGE_TEXELS * 2 ** clipmapIndex;
    widths.push(`${clipmapIndex}: ${width} m`);
  }
  return {
    Pages: [
      "White borders / red missing",
      "Page widths by clipmap index",
      widths.join(" · "),
    ].join("\n"),
    "Shadow softness": `Black: contact\nWhite: ${SHADOW_MAX_PENUMBRA_METERS * 100} cm radius`,
    Shadow: "White: lit\nBlack: shadow\nGrey: penumbra",
  };
};

export const addShadowBindings = (
  folder: DebugFolder,
  intensity: UniformNode<"float", number>,
) => {
  folder.addBinding(intensity, "value", {
    label: "Intensity",
    min: 0,
    max: 1,
    step: 0.05,
  });
  folder.addBinding(shadowClipmap.uResolutionBias, "value", {
    label: "Resolution bias",
    min: 0,
    max: 4,
    step: 1,
  });
};
