import { screenUV, vec4 } from "three/tsl";
import type { SceneColorPass } from "./SceneColorPass";
import type { WaterPass } from "./WaterPass";
import type { VolumetricFogPass } from "./VolumetricFogPass";
import { TexturePass } from "./TexturePass";

export class CompositePass extends TexturePass {
  constructor(
    sceneColorPass: SceneColorPass,
    waterPass: WaterPass,
    volumetricFogPass: VolumetricFogPass,
  ) {
    const scene = sceneColorPass.output.sample(screenUV);
    const water = waterPass.output.sample(screenUV).toVar();
    const waterDistance = water.a;
    const isWater = waterDistance.greaterThan(0);
    const color = isWater.select(vec4(water.rgb, 1), scene);
    super("Composite", volumetricFogPass.apply(color, screenUV, waterDistance));
  }
}
