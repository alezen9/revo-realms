import type { Node, UniformNode } from "three/webgpu";
import { Fn, float, mix, screenUV, step, vec3, vec4 } from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import {
  getLightPosition,
  getPageCoordinate,
  getPageSize,
  getWindowCenter,
  isPageInWindow,
  shadowClipmap,
} from "./pages/ShadowClipmap";
import type { ShadowFilter } from "./sampling/ShadowFilter";
import { getReceiverSlope } from "./sampling/shadowReceiver";
import type { ShadowSampler } from "./sampling/ShadowSampler";
import { isPageResident } from "./sampling/shadowDepth";
import {
  SHADOW_LEVEL_COUNT,
  SHADOW_MIN_TEXEL_METERS,
  SHADOW_PAGE_TEXELS,
} from "./shadowConfig";

export const isShadowDebugView = (view: string) =>
  view === "Shadow" || view === "Pages";

const shadowDebug = Fn<[sampler: ShadowSampler], Node<"vec4">>(([sampler]) => {
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const slope = getReceiverSlope(receiver.xyz).toVar();
  const visibility = sampler.resolveVisibility(
    screenUV,
    depth,
    receiver,
    slope,
  );
  return vec4(vec3(visibility), 1);
});

const pagesDebug = Fn<[sampler: ShadowSampler], Node<"vec4">>(([sampler]) => {
  const { filter } = sampler;
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const level = sampler.getSurfaceLevel(screenUV, receiver).toVar();
  const lightPosition = getLightPosition(receiver.xyz);
  const pagePosition = lightPosition.div(getPageSize(level)).toVar();
  const pageCoordinate = getPageCoordinate(pagePosition).toVar();
  const windowCenter = getWindowCenter(level);
  const page = filter.lookupPage(pageCoordinate, level);
  const isInWindow = isPageInWindow(pageCoordinate, windowCenter);
  const isResident = isPageResident(page).and(isInWindow);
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

export const createShadowDebugOutputs = (sampler: ShadowSampler) => ({
  Pages: pagesDebug(sampler),
  Shadow: shadowDebug(sampler),
});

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
    Shadow: "White: lit\nBlack: shadow\nGrey: penumbra",
  };
};

export const addShadowBindings = (
  folder: DebugFolder,
  intensity: UniformNode<"float", number>,
  filter: ShadowFilter,
) => {
  folder.addBinding(intensity, "value", {
    label: "Intensity",
    min: 0,
    max: 1,
    step: 0.05,
  });
  folder.addBinding(filter.uLightSize, "value", {
    label: "Light size",
    min: 0,
    max: 0.1,
    step: 0.001,
  });
  folder.addBinding(filter.uMaxSoftness, "value", {
    label: "Max softness",
    min: 0,
    max: 20,
    step: 0.5,
  });
  folder.addBinding(shadowClipmap.uSoftReceiverLevelBias, "value", {
    label: "Soft receiver level bias",
    min: 0,
    max: 5,
    step: 1,
  });
  folder.addBinding(shadowClipmap.uResolutionBias, "value", {
    label: "Resolution bias",
    min: 0,
    max: 4,
    step: 1,
  });
};
