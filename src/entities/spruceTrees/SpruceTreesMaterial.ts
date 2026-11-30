import {
  attribute,
  instanceIndex,
  normalMap,
  positionGeometry,
  positionLocal,
  sin,
  smoothstep,
  storage,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import {
  MeshLambertNodeMaterial,
  type StorageInstancedBufferAttribute,
} from "three/webgpu";
import { assets } from "../../systems";
import { toggleWireframe } from "../../systems/rendering/WireframeMaterials";
import { gameTime } from "../../systems/time/gameTime";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { uniforms } from "./spruceTreesConfig";

export class SpruceTreesCanopyMaterial extends MeshLambertNodeMaterial {
  constructor(matrices: StorageInstancedBufferAttribute) {
    super();
    this.forceSinglePass = true;

    const windWeight = attribute<"float">("_windweight");
    const branchSway = attribute<"vec4">("branchSway");

    const diffuse = texture(assets.resources.spruceCanopyDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uCanopyDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;

    const reach = smoothstep(0.65, 3, positionGeometry.xz.length());
    const time = gameTime.mul(uniforms.uCanopySwaySpeed);
    const breezeUv = positionLocal.xz
      .mul(0.012)
      .add(vec2(0.031, -0.019).mul(time));
    const breeze = texture(assets.resources.noiseAtlas, breezeUv, 2);
    const phase = time
      .mul(branchSway.z)
      .add(branchSway.w)
      .add(breeze.g.mul(1.4));
    const swing = sin(
      vec3(phase, phase.mul(1.61).add(2), phase.mul(1.23).add(1.4)),
    );
    const instanceMatrix = storage(matrices, "mat4", matrices.count)
      .toReadOnly()
      .element(instanceIndex);
    const heading = vec3(branchSway.x, 0, branchSway.y).transformDirection(
      instanceMatrix,
    );
    const acrossBranch = vec3(heading.z.negate(), 0, heading.x);
    const ambientSway = acrossBranch
      .mul(swing.x)
      .add(vec3(0, swing.y.mul(0.48), 0))
      .add(heading.mul(swing.z.mul(0.35)))
      .mul(breeze.r.mul(0.1).add(0.12))
      .mul(smoothstep(0, 1, windWeight));

    const { uCanopyWind } = uniforms;
    const gustStrength = breeze.r
      .mul(0.15)
      .add(0.25)
      .mul(windWeight.mul(windWeight).mul(0.55).add(0.45));
    const gustSway = vec3(uCanopyWind.x, 0, uCanopyWind.y).mul(gustStrength);
    this.positionNode = positionLocal.add(ambientSway.add(gustSway).mul(reach));
  }

  toggleWireframe() {
    toggleWireframe(this);
  }
}

export class SpruceTreesBarkMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;
    const _uv = uv().mul(uniforms.uBarkUvScale);
    const diffuse = texture(assets.resources.spruceBarkDiffuse, _uv);
    this.colorNode = diffuse.rgb.mul(uniforms.uBarkDiffuseScale);

    const normal = texture(assets.resources.spruceBarkNormal, _uv);
    this.normalNode = normalMap(normal, uniforms.uBarkNormalScale);
  }
}
