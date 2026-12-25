import { ColliderDesc } from "@dimforge/rapier3d";
import { Color, InstancedMesh, Object3D, Vector3 } from "three";
import {
  float,
  instanceIndex,
  mix,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
} from "three/tsl";
import { LINE_END, LINE_START } from "./Clothesline";
import { UP } from "../../axes";
import { RevoLambertMaterial } from "../../../engine/render/materials/RevoLambertMaterial";
import { shadowCasters } from "../../../engine/render/shadows/casters/ShadowCasters";
import { getCollisionGroups } from "../../../engine/physics/colliderTypes";
import { physics } from "../../../engine/physics/Physics";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";
import { debugPanel } from "../../../engine/debug/DebugPanel";

const CHIP_TILES_PER_METER = 0.4;
const GRAIN_TILES_PER_METER = 1;
const CHIP_EDGE_WIDTH = 0.02;
const NOISE_OFFSET_PER_POST = 0.37;

const uniforms = {
  uPaintColor: uniform(new Color(0.72, 0.66, 0.48)),
  uLightWoodColor: uniform(new Color(0.17, 0.08, 0.035)),
  uDarkWoodColor: uniform(new Color(0.045, 0.02, 0.01)),
  uWornShare: uniform(0.43),
};

type Post = { foot: Vector3; top: Vector3; radiusInMeters: number };

export const WEST_GOAL: [Post, Post] = [
  {
    foot: new Vector3(-50, 0, -174),
    top: new Vector3(-50.35, 4.1, -174.25),
    radiusInMeters: 0.18,
  },
  {
    foot: new Vector3(-50.1, 0, -166),
    top: new Vector3(-49.9, 3.8, -165.6),
    radiusInMeters: 0.16,
  },
];
export const EAST_GOAL: [Post, Post] = [
  {
    foot: new Vector3(30, 0, -175),
    top: new Vector3(30.25, 4.6, -174.6),
    radiusInMeters: 0.19,
  },
  {
    foot: new Vector3(30.1, 0, -165),
    top: new Vector3(30.4, 4.3, -165.2),
    radiusInMeters: 0.17,
  },
];
const CLOTHESLINE_POSTS: [Post, Post] = [
  {
    foot: new Vector3(0.13, 0, -196),
    top: LINE_START,
    radiusInMeters: 0.08,
  },
  {
    foot: new Vector3(19.87, 0, -196),
    top: LINE_END,
    radiusInMeters: 0.08,
  },
];

const POSTS = [...WEST_GOAL, ...EAST_GOAL, ...CLOTHESLINE_POSTS];

export class FootballPosts {
  constructor() {
    const { footballPostModel } = assets.resources;
    const { geometry } = assets.getMesh("football-post", footballPostModel);
    const material = new FootballPostMaterial();
    const mesh = new InstancedMesh(geometry, material, POSTS.length);
    mesh.name = "football-posts";

    for (const [index, { foot, top, radiusInMeters }] of POSTS.entries()) {
      const axis = top.clone().sub(foot);
      const heightInMeters = axis.length();
      const post = new Object3D();
      post.position.copy(foot);
      post.quaternion.setFromUnitVectors(UP, axis.normalize());
      post.scale.set(radiusInMeters, heightInMeters, radiusInMeters);
      post.updateMatrix();
      mesh.setMatrixAt(index, post.matrix);

      // physics
      const center = foot.clone().lerp(top, 0.5);
      const colliderDesc = ColliderDesc.cylinder(
        heightInMeters / 2,
        radiusInMeters,
      )
        .setTranslation(...center.toArray())
        .setRotation(post.quaternion)
        .setRestitution(0.4)
        .setCollisionGroups(getCollisionGroups("footballPost"));
      physics.addCollider(colliderDesc);
    }
    stage.mainScene.add(mesh);
    shadowCasters.add(mesh);

    this.debug();
  }

  private debug() {
    const folder = debugPanel.landmarks.addFolder({
      title: "Football posts",
      expanded: false,
    });
    folder.addBinding(uniforms.uPaintColor, "value", {
      label: "Paint color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uLightWoodColor, "value", {
      label: "Light wood color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uDarkWoodColor, "value", {
      label: "Dark wood color",
      view: "color",
      color: { type: "float" },
    });
    folder.addBinding(uniforms.uWornShare, "value", {
      label: "Worn share",
      min: 0,
      max: 1,
    });
  }
}

class FootballPostMaterial extends RevoLambertMaterial {
  constructor() {
    super();
    const { noise } = assets.resources;

    const around = uv().x;
    const noiseOffset = float(instanceIndex).mul(NOISE_OFFSET_PER_POST);
    const heightInMeters = positionWorld.y.add(noiseOffset);
    const chipUv = vec2(around, heightInMeters.mul(CHIP_TILES_PER_METER));
    const grainUv = vec2(around, heightInMeters.mul(GRAIN_TILES_PER_METER));
    const chipNoise = texture(noise, chipUv).g;
    const grain = texture(noise, grainUv).b;
    const isPainted = smoothstep(
      uniforms.uWornShare,
      uniforms.uWornShare.add(CHIP_EDGE_WIDTH),
      chipNoise,
    );
    const wood = mix(uniforms.uDarkWoodColor, uniforms.uLightWoodColor, grain);
    this.colorNode = mix(wood, uniforms.uPaintColor, isPainted);
  }
}
