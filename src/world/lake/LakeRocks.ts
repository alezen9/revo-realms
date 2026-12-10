import { ColliderDesc } from "@dimforge/rapier3d";
import { Matrix4, Mesh, Quaternion, Vector3 } from "three";
import { texture, uniform, uv } from "three/tsl";
import type { FrogSpots } from "./FrogSpots";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import {
  shadowCasters,
  type ShadowCaster,
} from "../../engine/render/shadows/casters/ShadowCasters";
import { physics } from "../../engine/physics/Physics";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

const uniforms = {
  uDiffuseScale: uniform(3),
  uUvScale: uniform(0.25),
};

const shadowSettings = { depthBias: 0 };

export class LakeRocks {
  constructor(frogSpots: FrogSpots) {
    const { lakeRocksModel, terrainModel } = assets.resources;

    const { geometry } = assets.getMesh("lake-rocks", lakeRocksModel);
    const rocks = new Mesh(geometry, new LakeRocksMaterial());
    rocks.name = "lake-rocks";
    stage.mainScene.add(rocks);
    const shadow = shadowCasters.add(rocks, shadowSettings);

    // frog spots
    const markers = assets.getObject("frog-rock-spots", terrainModel);
    markers.updateWorldMatrix(true, true);
    const frogSpot = new Vector3();
    for (const marker of markers.children) {
      marker.getWorldPosition(frogSpot);
      frogSpots.register(frogSpot);
    }

    this.debug(shadow);
  }

  private debug(shadow: ShadowCaster) {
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
    folder
      .addBinding(shadowSettings, "depthBias", {
        label: "Shadow bias (m)",
        min: 0,
        max: 0.5,
        step: 0.001,
      })
      .on("change", ({ value }) => shadow.setDepthBias(value));
  }
}

export const addLakeRockCollider = async () => {
  const { lakeRocksModel, lakeRocksPlacements } = assets.resources;
  const { buffer, byteOffset, byteLength } = lakeRocksPlacements;
  if (byteLength < 16 * Float32Array.BYTES_PER_ELEMENT)
    return Promise.reject(
      new Error("Surfacing lake rock has no placement matrix"),
    );
  const surfacingPlacement = new Float32Array(buffer, byteOffset, 16);
  if (!surfacingPlacement.every(Number.isFinite))
    return Promise.reject(
      new Error("Surfacing lake rock placement is invalid"),
    );

  const surfacing = assets.getMesh("lake-rock-surfacing", lakeRocksModel);
  const placement = new Matrix4().fromArray(surfacingPlacement);
  if (placement.determinantAffine() === 0)
    return Promise.reject(
      new Error("Surfacing lake rock placement is singular"),
    );
  const position = new Vector3();
  const quaternion = new Quaternion();
  const scale = new Vector3();
  placement.decompose(position, quaternion, scale);

  const vertices = surfacing.geometry.getAttribute("position");
  if (vertices.count < 4)
    return Promise.reject(
      new Error("Surfacing lake rock needs at least four hull vertices"),
    );
  const hull = Float32Array.from(vertices.array, (value) => value * scale.x);
  if (!hull.every(Number.isFinite))
    return Promise.reject(
      new Error("Surfacing lake rock hull has invalid vertices"),
    );
  const colliderDesc = ColliderDesc.convexHull(hull);
  if (!colliderDesc)
    return Promise.reject(new Error("Surfacing lake rock has no convex hull"));
  colliderDesc.setTranslation(...position.toArray()).setRotation(quaternion);
  try {
    const collider = physics.addCollider(colliderDesc);
    const volume = collider.volume();
    if (Number.isFinite(volume) && volume > 0) return;
    physics.removeCollider(collider);
  } catch (error) {
    return Promise.reject(
      new Error("Surfacing lake rock hull could not be added", {
        cause: error,
      }),
    );
  }
  return Promise.reject(new Error("Surfacing lake rock hull has no volume"));
};

class LakeRocksMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const rockUv = uv().mul(uniforms.uUvScale);
    const diffuse = texture(assets.resources.lakeRocksDiffuse, rockUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);
  }
}
