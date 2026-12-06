import type { Stage } from "../../engine/render/Stage";
import type { Assets } from "../../engine/assets/Assets";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import { InstancedMesh, Matrix4 } from "three";
import { texture } from "three/tsl";

import { debugLakePlants } from "./lakePlantsDebug";
import { LakePlantsMaterial } from "./LakePlantsMaterial";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { vsmCasters } from "../../engine/render/shadows/casters/VSMCasters";

export class LakePlants {
  private readonly disposers: VoidFunction[] = [];

  constructor(assets: Assets, stage: Stage, debugPanel: DebugPanel) {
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

      const material = new LakePlantsMaterial(atmosphere, diffuse, tintVariety);
      const mesh = new InstancedMesh(geometry, material, matrices.length / 16);
      for (let index = 0; index < mesh.count; index++)
        mesh.setMatrixAt(index, matrix.fromArray(matrices, index * 16));
      mesh.name = name;
      this.disposers.push(mesh.dispose.bind(mesh));
      this.disposers.push(material.dispose.bind(material));
      stage.mainScene.add(mesh);
      this.disposers.push(mesh.removeFromParent.bind(mesh));
      this.disposers.push(
        vsmCasters.registerMesh(mesh, {
          id: name,
          castsShadow: true,
          opacityNode: texture(diffuse).a,
        }),
      );
    }

    const folder = debugLakePlants(debugPanel);
    this.disposers.push(folder.dispose.bind(folder));
  }

  dispose() {
    for (const dispose of this.disposers.reverse()) dispose();
    this.disposers.length = 0;
  }
}
