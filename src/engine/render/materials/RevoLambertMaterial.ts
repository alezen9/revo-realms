import {
  MeshLambertNodeMaterial,
  PhongLightingModel,
  type LightingModel,
  type Node,
} from "three/webgpu";
import { vec3 } from "three/tsl";
import type { Atmosphere } from "../atmosphere/Atmosphere";
import { createShadowOutputs } from "./shadowOutputs";

type LightingBuilder = Parameters<LightingModel["start"]>[0];
type DirectLight = Parameters<LightingModel["direct"]>[0] & {
  reflectedLight: {
    directDiffuse: ReturnType<typeof vec3>;
    directSpecular: ReturnType<typeof vec3>;
  };
};

class DirectSunPhongLightingModel extends PhongLightingModel {
  readonly directSun = vec3().toVar("directSun");

  constructor(private readonly atmosphere: Atmosphere) {
    super(false);
  }

  direct(lightData: DirectLight, builder: LightingBuilder) {
    const { lightNode, reflectedLight } = lightData;
    if (
      !("light" in lightNode) ||
      !this.atmosphere.isSunLight(lightNode.light)
    ) {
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

export class RevoLambertMaterial extends MeshLambertNodeMaterial {
  readonly receiveShadow: boolean;

  constructor(
    private readonly atmosphere: Atmosphere,
    {
      receiveShadow = true,
      ...parameters
    }: NonNullable<ConstructorParameters<typeof MeshLambertNodeMaterial>[0]> & {
      receiveShadow?: boolean;
    } = {},
  ) {
    super(parameters);
    this.receiveShadow = receiveShadow;
  }

  softShadowNode?: Node<"float">;
  extraDirectSunNode?: Node<"vec3">;
  declare emissiveNode: Node<"vec3"> | null;

  setupLightingModel() {
    const lightingModel = new DirectSunPhongLightingModel(this.atmosphere);
    let sunLight: Node<"vec3"> = lightingModel.directSun;
    if (this.extraDirectSunNode)
      sunLight = sunLight.add(this.extraDirectSunNode);
    this.mrtNode = createShadowOutputs(
      this.receiveShadow ? sunLight : vec3(0),
      {
        fogTransmittance: this.fog
          ? this.atmosphere.fogTransmittance
          : undefined,
        softShadow: this.softShadowNode,
      },
    );
    return lightingModel;
  }
}
