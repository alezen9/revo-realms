import { float, screenUV, vec4 } from "three/tsl";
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
    const sceneBehindWater = sceneColorPass.output.sample(screenUV);
    const water = waterPass.output.sample(screenUV).toVar();
    const waterSurface = vec4(water.rgb, 1);
    const waterColor = water.a
      .greaterThan(0)
      .select(waterSurface, sceneBehindWater);
    const compositeColor = volumetricFogPass.apply(
      waterColor,
      screenUV,
      water.a,
    );
    super("Composite", compositeColor);
  }
}

export class CompositeWithoutWaterPass extends TexturePass {
  constructor(
    sceneColorPass: SceneColorPass,
    volumetricFogPass: VolumetricFogPass,
    compositePass: CompositePass,
  ) {
    const compositeColor = volumetricFogPass.apply(
      sceneColorPass.shadowedColor,
      screenUV,
      float(0),
    );
    const { renderTarget } = compositePass;
    super("Composite without water", compositeColor, { renderTarget });
  }
}
