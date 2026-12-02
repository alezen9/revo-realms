import {
  cameraFar,
  cameraNear,
  Fn,
  luminance,
  perspectiveDepthToViewZ,
  positionView,
  screenUV,
  smoothstep,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { graphics, lighting } from "../../../systems";
import { config, uniforms } from "./rainConfig";

const {
  EDGE_FADE_SHARE,
  SOFT_DEPTH_IN_METERS,
  NEAR_FADE_START_IN_METERS,
  NEAR_FADE_END_IN_METERS,
  SKY_LIGHT_RATIO,
} = config;

export const computeEdgeFade = Fn<[dropXZ: Node<"vec2">], Node<"float">>(
  ([dropXZ]) => {
    const { uPlayerPosition, uRainDistance } = uniforms;
    const playerOffset = dropXZ.sub(uPlayerPosition.xz).abs();
    const edgeDistance = playerOffset.x.max(playerOffset.y);
    const edgeFadeStart = uRainDistance.mul(EDGE_FADE_SHARE);
    const edgeRamp = smoothstep(edgeFadeStart, uRainDistance, edgeDistance);
    return edgeRamp.oneMinus();
  },
);

export const computeSceneFade = Fn<[depthSlack: Node<"float">], Node<"float">>(
  ([depthSlack]) => {
    const sceneDepthSample = graphics.mainSceneDepthNode.sample(screenUV).r;
    const sceneViewZ = perspectiveDepthToViewZ(
      sceneDepthSample,
      cameraNear,
      cameraFar,
    );
    const sceneDistance = sceneViewZ.negate();
    const fragmentDistance = positionView.z.negate();
    const depthGap = sceneDistance.sub(fragmentDistance);
    const slackedGap = depthGap.add(depthSlack);
    const depthFade = slackedGap.div(SOFT_DEPTH_IN_METERS).clamp();
    const nearFade = smoothstep(
      NEAR_FADE_START_IN_METERS,
      NEAR_FADE_END_IN_METERS,
      fragmentDistance,
    );
    return depthFade.mul(nearFade);
  },
);

export const computeSkyBrightness = Fn<[], Node<"float">>(() => {
  const skyRadiance = lighting.uHemiSkyColor.mul(lighting.uHemiIntensity);
  const skyLuminance = luminance(skyRadiance);
  return skyLuminance.mul(SKY_LIGHT_RATIO);
});
