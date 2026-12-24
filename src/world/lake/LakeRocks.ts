import { ColliderDesc } from "@dimforge/rapier3d";
import { Matrix4, Mesh, Quaternion, Vector3 } from "three";
import { texture, uniform, uv } from "three/tsl";
import type { FrogSpots } from "./FrogSpots";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../engine/render/shadows/casters/ShadowCasters";
import { surfaceHeight } from "../../engine/render/SurfaceHeight";
import { physics } from "../../engine/physics/Physics";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const uniforms = {
  uDiffuseScale: uniform(3),
  uUvScale: uniform(0.25),
};

export class LakeRocks {
  constructor(frogSpots: FrogSpots) {
    const { lakeRocksModel, terrainModel } = assets.resources;

    const { geometry } = assets.getMesh("lake-rocks", lakeRocksModel);
    const rocks = new Mesh(geometry, new LakeRocksMaterial());
    rocks.name = "lake-rocks";
    stage.mainScene.add(rocks);
    shadowCasters.add(rocks);
    surfaceHeight.add(rocks);
    addSurfacingRockCollider();

    // frog spots
    const markers = assets.getObject("frog-rock-spots", terrainModel);
    markers.updateWorldMatrix(true, true);
    const frogSpot = new Vector3();
    for (const marker of markers.children) {
      marker.getWorldPosition(frogSpot);
      frogSpots.register(frogSpot);
    }

    this.debug();
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Lake rocks",
      expanded: false,
    });
    folder.addBinding(uniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 4,
    });
    folder.addBinding(uniforms.uUvScale, "value", {
      label: "UV scale",
      min: 0.1,
      max: 8,
      step: 0.05,
    });
  }
}

const addSurfacingRockCollider = () => {
  const { lakeRocksModel, lakeRocksPlacements } = assets.resources;
  const rock = assets.getMesh("lake-rock-surfacing", lakeRocksModel);
  const placement = new Matrix4().fromArray(
    new Float32Array(
      lakeRocksPlacements.buffer,
      lakeRocksPlacements.byteOffset,
      16,
    ),
  );
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  placement.decompose(position, quaternion, scale);

  const hullGeometry = rock.geometry.clone().scale(scale.x, scale.x, scale.x);
  const colliderDesc = ColliderDesc.convexHull(
    Float32Array.from(hullGeometry.attributes.position.array),
  );
  if (!colliderDesc) return;
  colliderDesc.setTranslation(...position.toArray()).setRotation(quaternion);
  physics.addCollider(colliderDesc);
};

class LakeRocksMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const rockUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.lakeRocksDiffuse, rockUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
  }
}
