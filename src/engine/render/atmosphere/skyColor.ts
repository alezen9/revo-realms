import { float, Fn, mix, uniform, vec3, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";
import { cloudLayer } from "./CloudLayer";
import { sampleSkyView } from "./luts/SkyViewLut";

const NIGHT_GLOW_AT_HORIZON = vec3(0.009, 0.013, 0.02);
const NIGHT_GLOW_ABOVE = vec3(0.004, 0.006, 0.01);
const FLASH_IN_CLOUDS = vec3(2, 2.15, 2.5);

export const uLightningFlash = uniform(0);

// rgb -> sky with its clouds
// a -> share of the sky behind the clouds that shows
export const getSky = Fn<
  [origin: Node<"vec3">, ray: Node<"vec3">],
  Node<"vec4">
>(([origin, ray]) => {
  const nightGlow = mix(NIGHT_GLOW_AT_HORIZON, NIGHT_GLOW_ABOVE, ray.y.clamp());
  const air = sampleSkyView(ray).add(nightGlow).toVar();
  const clouds = cloudLayer.sample(origin, ray, air).toVar();
  return vec4(mix(air, clouds.rgb, clouds.a), float(1).sub(clouds.a));
});

export const getFlash = Fn<[clearShare: Node<"float">], Node<"vec3">>(
  ([clearShare]) =>
    FLASH_IN_CLOUDS.mul(uLightningFlash).mul(float(1).sub(clearShare)),
);
