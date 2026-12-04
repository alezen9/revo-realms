import {
  DirectionalLight,
  MeshStandardNodeMaterial,
  PhysicalLightingModel,
  type LightingModel,
} from "three/webgpu";
import { fogDirectSun } from "../../atmosphere/SceneFog";
import { mrt, vec3, vec4 } from "three/tsl";
import { toggleWireframe } from "../WireframeMaterials";

type LightingBuilder = Parameters<LightingModel["start"]>[0];
type DirectLight = Parameters<LightingModel["direct"]>[0] & {
  reflectedLight: {
    directDiffuse: ReturnType<typeof vec3>;
    directSpecular: ReturnType<typeof vec3>;
  };
};

class DirectSunPhysicalLightingModel extends PhysicalLightingModel {
  readonly directSun = vec3().toVar("directSun");

  direct(lightData: DirectLight, builder: LightingBuilder) {
    const { lightNode, reflectedLight } = lightData;
    if (
      !("light" in lightNode) ||
      !(lightNode.light instanceof DirectionalLight)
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

export class RevoStandardMaterial extends MeshStandardNodeMaterial {
  setupLightingModel() {
    const lightingModel = new DirectSunPhysicalLightingModel();
    this.mrtNode = mrt({
      directSun: vec4(fogDirectSun(lightingModel.directSun), 1),
    });
    return lightingModel;
  }

  toggleWireframe() {
    toggleWireframe(this);
  }
}
