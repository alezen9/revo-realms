import {
  mix,
  normalMap,
  positionGeometry,
  positionLocal,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshLambertNodeMaterial } from "three/webgpu";
import { assets } from "../../systems";
import { toggleWireframe } from "../../systems/rendering/WireframeMaterials";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
import { computeGust } from "../environment/wind";
import { uniforms } from "./spruceTreesConfig";

export class SpruceTreesCanopyMaterial extends MeshLambertNodeMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;

    const diffuse = texture(assets.resources.spruceCanopyDiffuse, uv());
    this.colorNode = diffuse.rgb.mul(uniforms.uCanopyDiffuseScale);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;

    const distanceFromTrunk = positionGeometry.xz.length();
    const reach = smoothstep(0.65, 3, distanceFromTrunk);
    const canopyXZ = positionLocal.xz;
    const gust = computeGust(canopyXZ);
    const gustShare = mix(0.4, 1, gust);

    const waveOffset = canopyXZ.dot(vec2(0.11, 0.07));
    const phase = uniforms.uCanopySwayPhase.sub(waveOffset);
    const verticalPhase = phase.mul(1.61).add(2);
    const crossPhase = phase.mul(1.23).add(1.4);
    const swingPhases = vec3(phase, verticalPhase, crossPhase);
    const swing = sin(swingPhases).mul(vec3(1, 0.48, 1));
    const ambientStrength = gustShare.mul(uniforms.uCanopyAmbientAmount);
    const ambientSway = swing.mul(ambientStrength);

    const { uCanopyWind } = uniforms;
    const windPush = vec3(uCanopyWind.x, 0, uCanopyWind.y);
    const gustStrength = gustShare.mul(uniforms.uCanopyGustAmount);
    const gustSway = windPush.mul(gustStrength);

    const sway = ambientSway.add(gustSway).mul(reach);
    this.positionNode = positionLocal.add(sway);
  }

  toggleWireframe() {
    toggleWireframe(this);
  }
}

export class SpruceTreesBarkMaterial extends VSMReceiverLambertMaterial {
  constructor() {
    super();
    this.forceSinglePass = true;
    const barkUv = uv().mul(uniforms.uBarkUvScale);
    const diffuse = texture(assets.resources.spruceBarkDiffuse, barkUv);
    this.colorNode = diffuse.rgb.mul(uniforms.uBarkDiffuseScale);

    const normal = texture(assets.resources.spruceBarkNormal, barkUv);
    this.normalNode = normalMap(normal, uniforms.uBarkNormalScale);
  }
}
