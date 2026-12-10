import { Color, DoubleSide, InstancedMesh, Matrix4, type Texture } from "three";
import {
  float,
  hash,
  instanceIndex,
  mix,
  texture,
  transformNormalToView,
  uniform,
  uv,
  varying,
  vec3,
} from "three/tsl";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const uniforms = {
  uTint: uniform(new Color(0.33, 0.55, 0.3)),
  uVariantTint: uniform(new Color(0.5, 0.5, 0.22)),
  uBrightnessSpread: uniform(0.25),
  uDiffuseScale: uniform(3.5),
};

export class LakePlants {
  constructor() {
    const {
      reedsModel,
      reedsPlacements,
      reedsDiffuse,
      seaweedModel,
      seaweedPlacements,
      seaweedDiffuse,
    } = assets.resources;

    const kinds = [
      {
        name: "reeds",
        model: reedsModel,
        placements: reedsPlacements,
        diffuse: reedsDiffuse,
        tintVariety: 0,
      },
      {
        name: "seaweed",
        model: seaweedModel,
        placements: seaweedPlacements,
        diffuse: seaweedDiffuse,
        tintVariety: 1,
      },
    ];

    const matrix = new Matrix4();
    for (const { name, model, placements, diffuse, tintVariety } of kinds) {
      const { geometry } = assets.getMesh(name, model);
      const { buffer, byteOffset, byteLength } = placements;
      const matrices = new Float32Array(buffer, byteOffset, byteLength / 4);

      const material = new LakePlantsMaterial(diffuse, tintVariety);
      const mesh = new InstancedMesh(geometry, material, matrices.length / 16);
      for (let index = 0; index < mesh.count; index++)
        mesh.setMatrixAt(index, matrix.fromArray(matrices, index * 16));
      mesh.name = name;
      stage.mainScene.add(mesh);
      shadowCasters.add(mesh);
    }

    this.debug();
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Lake plants",
      expanded: false,
    });
    folder.addBinding(uniforms.uTint, "value", {
      label: "Tint",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uVariantTint, "value", {
      label: "Variant tint",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uBrightnessSpread, "value", {
      label: "Brightness spread",
      min: 0,
      max: 0.6,
      step: 0.01,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 6,
    });
  }
}

class LakePlantsMaterial extends RevoLambertMaterial {
  constructor(diffuse: Texture, tintVariety: number) {
    super();
    this.side = DoubleSide;

    const tintRoll = varying(hash(instanceIndex)).mul(tintVariety);
    const brightnessSeed = varying(hash(instanceIndex.add(7919)));
    const brightnessRoll = brightnessSeed.mul(2).sub(1).mul(tintVariety);
    const tint = mix(uniforms.uTint, uniforms.uVariantTint, tintRoll);
    const brightnessOffset = brightnessRoll.mul(uniforms.uBrightnessSpread);
    const brightness = float(1).add(brightnessOffset);

    const plant = texture(diffuse, uv());
    const tinted = plant.rgb.mul(tint).mul(brightness);
    this.colorNode = tinted.mul(uniforms.uDiffuseScale);
    this.opacityNode = plant.a;
    this.alphaTest = 0.4;
    this.normalNode = transformNormalToView(vec3(0, 1, 0));
  }
}
