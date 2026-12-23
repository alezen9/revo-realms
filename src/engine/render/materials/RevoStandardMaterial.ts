import {
  MeshStandardNodeMaterial,
  PhysicalLightingModel,
  type LightingModel,
  type Node,
} from "three/webgpu";
import { normalWorld, vec3 } from "three/tsl";
import type { LightingContext } from "three/src/nodes/lighting/LightingContextNode.js";
import { createShadowOutputs } from "./shadowOutputs";
import { atmosphere } from "../atmosphere/Atmosphere";

type LightingBuilder = Parameters<LightingModel["start"]>[0];
type DirectLight = Parameters<LightingModel["direct"]>[0] & {
  reflectedLight: {
    directDiffuse: ReturnType<typeof vec3>;
    directSpecular: ReturnType<typeof vec3>;
  };
};

class DirectSunPhysicalLightingModel extends PhysicalLightingModel {
  readonly directSun = vec3().toVar("directSun");
  reflectionNode?: Node<"vec3">;

  indirect(
    builder: LightingBuilder & {
      context: LightingContext & {
        irradiance: Node<"vec3">;
        radiance: Node<"vec3">;
      };
    },
  ) {
    const { irradiance, radiance } = builder.context;
    irradiance.addAssign(atmosphere.surfaceIrradiance(normalWorld));
    if (this.reflectionNode) radiance.addAssign(this.reflectionNode);
    super.indirect(builder);
  }

  direct(lightData: DirectLight, builder: LightingBuilder) {
    const { lightNode, reflectedLight } = lightData;
    if (!("light" in lightNode) || !atmosphere.isSunLight(lightNode.light)) {
      super.direct(lightData, builder);
      return;
    }

    const diffuseBefore = vec3(reflectedLight.directDiffuse).toVar();
    const specularBefore = vec3(reflectedLight.directSpecular).toVar();
    super.direct(lightData, builder);
    const diffuseGain = vec3(reflectedLight.directDiffuse).sub(diffuseBefore);
    const specularGain = vec3(reflectedLight.directSpecular).sub(
      specularBefore,
    );
    this.directSun.addAssign(diffuseGain.add(specularGain));
  }
}

export class RevoStandardMaterial extends MeshStandardNodeMaterial {
  readonly receiveShadow: boolean;

  constructor({
    receiveShadow = true,
    ...parameters
  }: NonNullable<ConstructorParameters<typeof MeshStandardNodeMaterial>[0]> & {
    receiveShadow?: boolean;
  } = {}) {
    super(parameters);
    this.receiveShadow = receiveShadow;
  }

  extraDirectSunNode?: Node<"vec3">;
  reflectionNode?: Node<"vec3">;

  setupLightingModel() {
    const lightingModel = new DirectSunPhysicalLightingModel();
    lightingModel.reflectionNode = this.reflectionNode;
    let sunLight: Node<"vec3"> = lightingModel.directSun;
    if (this.extraDirectSunNode)
      sunLight = sunLight.add(this.extraDirectSunNode);
    this.mrtNode = createShadowOutputs(this.receiveShadow ? sunLight : vec3(0));
    return lightingModel;
  }
}
