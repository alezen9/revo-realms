import { mix, screenUV, vec4 } from "three/tsl";
import type { SceneColorPass } from "./SceneColorPass";
import type { WaterPass } from "./WaterPass";
import type { VolumetricLightPass } from "./VolumetricLightPass";
import { TexturePass } from "./TexturePass";

export class CompositePass extends TexturePass {
  constructor(
    sceneColorPass: SceneColorPass,
    waterPass: WaterPass,
    volumetricLightPass: VolumetricLightPass,
  ) {
    const sceneBehindWater = sceneColorPass.output.sample(screenUV);
    const water = waterPass.output.sample(screenUV);
    const waterSurface = vec4(water.rgb, 1);
    const waterColor = mix(sceneBehindWater, waterSurface, water.a);
    const volumetricLight = volumetricLightPass.output.sample(screenUV);
    const volumetricRadiance = vec4(volumetricLight.rgb, 0);
    const compositeColor = waterColor.add(volumetricRadiance);
    super("Composite", compositeColor);
  }
}

export class CompositeWithoutWaterPass extends TexturePass {
  constructor(
    sceneColorPass: SceneColorPass,
    volumetricLightPass: VolumetricLightPass,
    compositePass: CompositePass,
  ) {
    const volumetricLight = volumetricLightPass.output.sample(screenUV);
    const volumetricRadiance = vec4(volumetricLight.rgb, 0);
    const compositeColor = sceneColorPass.shadowedColor.add(volumetricRadiance);
    const { renderTarget } = compositePass;
    super("Composite without water", compositeColor, { renderTarget });
  }
}
