import { NoToneMapping } from "three";
import type { Node, UniformNode } from "three/webgpu";
import {
  Fn,
  float,
  mix,
  renderOutput,
  screenUV,
  step,
  vec3,
  vec4,
} from "three/tsl";
import type { DebugFolder } from "../../tooling/debug/DebugPanel";
import {
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageSize,
  isPageInWindow,
  getWindowCenter,
  vsmResolutionBias,
  vsmSoftReceiverLevelBias,
  type VSMClipmap,
} from "./pages/VSMClipmap";
import type { VSMPages } from "./pages/VSMPages";
import type { VSMSampler } from "./sampling/VSMSampler";
import type { VSMVolumetricLight } from "./VSMVolumetricLight";
import {
  VSM_LEVEL_COUNT,
  VSM_MIN_TEXEL_METERS,
  VSM_PAGE_TEXELS,
} from "./vsmConfig";

export const isShadowDebugView = (view: string) =>
  view === "Shadow" || view === "Pages";

const shadowDebug = Fn<[sampler: VSMSampler], Node<"vec4">>(([sampler]) => {
  const { depth, worldPosition, viewDistance } = sampler.getReceiver(screenUV);
  const visibility = sampler.resolveVisibility(
    screenUV,
    depth,
    worldPosition,
    viewDistance,
  );
  return vec4(vec3(visibility), 1);
});

const pagesDebug = Fn<
  [clipmap: VSMClipmap, pages: VSMPages, sampler: VSMSampler],
  Node<"vec4">
>(([clipmap, pages, sampler]) => {
  const { depth, worldPosition, viewDistance } = sampler.getReceiver(screenUV);
  const clipmapIndex = sampler
    .getSurfaceClipmapIndex(screenUV, viewDistance)
    .toVar();
  const pagePosition = getLightPosition(worldPosition, clipmap.lightBasis)
    .div(getPageSize(clipmapIndex))
    .toVar();
  const pageCoordinate = getPageCoordinate(pagePosition).toVar();
  const pageKey = getPageKey(clipmapIndex, pageCoordinate);
  const windowCenter = getWindowCenter(
    clipmap.cameraPosition,
    clipmap.lightBasis,
    clipmapIndex,
  );
  const page = pages.resolvePage(pageKey, pageCoordinate);
  const isResident = page.isResident.and(
    isPageInWindow(pageCoordinate, windowCenter),
  );
  const pageUv = pagePosition.fract();
  const edgeDistance = pageUv.min(float(1).sub(pageUv));
  const pageColor = vec3(0.37, 0.61, 0.83)
    .mul(float(clipmapIndex))
    .fract()
    .mul(0.6)
    .add(0.3);
  const outline = step(edgeDistance.x.min(edgeDistance.y), 0.025).mul(0.7);
  const residentColor = mix(pageColor, vec3(1), outline);
  const color = isResident.select(residentColor, vec3(1, 0, 0));
  return vec4(depth.lessThan(1).select(color, vec3(0)), 1);
});

export const createShadowDebugOutputs = (
  clipmap: VSMClipmap,
  pages: VSMPages,
  sampler: VSMSampler,
  volumetricLight: VSMVolumetricLight,
) => ({
  Pages: renderOutput(pagesDebug(clipmap, pages, sampler), NoToneMapping),
  Shadow: renderOutput(shadowDebug(sampler), NoToneMapping),
  "Volumetric light": renderOutput(
    vec4(volumetricLight.sample(), 1),
    NoToneMapping,
  ),
});

export const createShadowDebugLegends = (): Record<string, string> => {
  const widths: string[] = [];
  for (let clipmapIndex = 0; clipmapIndex < VSM_LEVEL_COUNT; clipmapIndex++) {
    const width = VSM_MIN_TEXEL_METERS * VSM_PAGE_TEXELS * 2 ** clipmapIndex;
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
  filter: VSMSampler["filter"],
) => {
  folder.addBinding(intensity, "value", {
    label: "Intensity",
    min: 0,
    max: 1,
    step: 0.05,
  });
  folder.addBinding(filter.lightSize, "value", {
    label: "Light size",
    min: 0,
    max: 0.1,
    step: 0.001,
  });
  folder.addBinding(filter.maxSoftness, "value", {
    label: "Max softness",
    min: 0,
    max: 16,
    step: 0.5,
  });
  folder.addBinding(vsmSoftReceiverLevelBias, "value", {
    label: "Soft receiver level bias",
    min: 0,
    max: 4,
    step: 1,
  });
  folder.addBinding(vsmResolutionBias, "value", {
    label: "Resolution bias",
    min: 0,
    max: 4,
    step: 1,
  });
};
