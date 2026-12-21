import type { Node, UniformNode } from "three/webgpu";
import {
  Fn,
  If,
  float,
  mix,
  screenUV,
  step,
  uint,
  vec3,
  vec4,
} from "three/tsl";
import type { DebugFolder } from "../../debug/DebugPanel";
import {
  getFinestLevel,
  getLightPosition,
  getPageCoordinate,
  getPageKey,
  getPageMeters,
  shadowClipmap,
} from "./pages/ShadowClipmap";
import type { ShadowPageCache } from "./pages/ShadowPageCache";
import { getReceiverSlope, type ShadowSampler } from "./sampling/ShadowSampler";
import { SHADOW_FIRST_PAGE_METERS, SHADOW_LEVEL_COUNT } from "./shadowConfig";

export const isShadowDebugView = (view: string) =>
  view === "Shadow" || view === "Pages";

const pagesDebug = Fn<
  [sampler: ShadowSampler, cache: ShadowPageCache],
  Node<"vec4">
>(([sampler, cache]) => {
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const level = uint(getFinestLevel(receiver.w)).toVar();
  const lightPosition = getLightPosition(receiver.xyz).toVar();
  const pageMeters = getPageMeters(level);
  const pagePosition = lightPosition.xy.div(pageMeters.xy).toVar();
  const coordinate = getPageCoordinate(lightPosition, level);
  const slot = cache.getSlot(getPageKey(coordinate, level));
  const hasCasters = slot.greaterThan(0);
  const pageUv = pagePosition.fract();
  const edgeDistance = pageUv.min(float(1).sub(pageUv));
  const pageColor = vec3(0.37, 0.61, 0.83)
    .mul(float(level))
    .fract()
    .mul(0.6)
    .add(0.3);
  const outline = step(edgeDistance.x.min(edgeDistance.y), 0.025).mul(0.7);
  const outlinedColor = mix(pageColor, vec3(1), outline);
  const color = outlinedColor.mul(hasCasters.select(float(1), float(0.25)));
  return vec4(depth.lessThan(1).select(color, vec3(0)), 1);
});

const shadowDebug = Fn<[sampler: ShadowSampler], Node<"float">>(([sampler]) => {
  const depth = sampler.sampleDepth(screenUV).toVar();
  const receiver = sampler.getReceiver(screenUV, depth).toVar();
  const slope = getReceiverSlope(receiver.xyz).toVar();
  const shadow = float(1).toVar();
  If(depth.lessThan(1), () => {
    shadow.assign(sampler.sampleSurface(receiver, slope));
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
    Shadow: vec4(vec3(shadow), 1),
  };
};

export const createShadowDebugLegends = (): Record<string, string> => {
  const widths: string[] = [];
  for (let level = 0; level < SHADOW_LEVEL_COUNT; level++)
    widths.push(`${level}: ${SHADOW_FIRST_PAGE_METERS * 2 ** level} m`);
  return {
    Pages: [
      "Bright: page with casters / dark: no casters",
      "Page widths by level",
      widths.join(" · "),
    ].join("\n"),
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
  folder.addBinding(shadowClipmap, "lightSizeInDegrees", {
    label: "Light size (degrees)",
    min: 0.1,
    max: 1.5,
    step: 0.05,
  });
  folder.addBinding(shadowClipmap.uLevelBias, "value", {
    label: "Coarser levels",
    min: 0,
    max: 3,
    step: 1,
  });
};
