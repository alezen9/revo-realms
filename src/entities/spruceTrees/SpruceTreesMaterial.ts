import {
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
import { assets, environment } from "../../systems";
import { gameTime } from "../../systems/time/gameTime";
import { computeWindFieldUv, computeWindVelocity } from "../../shaders/wind";
import { toggleWireframe } from "../../systems/rendering/WireframeMaterials";
import { VSMReceiverLambertMaterial } from "../../systems/vsm/VSMReceiverMaterials";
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
    const windFieldUv = computeWindFieldUv(
      canopyXZ,
      environment.uWindTravel,
      environment.uWindFieldSize,
    );
    const windSample = texture(assets.resources.noiseAtlas, windFieldUv);
    const windVelocity = computeWindVelocity(
      windSample,
      environment.uWindVelocity,
      environment.uWindVariation,
    );
    const windSpeed = windVelocity.length();
    const lean = windVelocity.mul(windSpeed).mul(uniforms.uCanopyDrag);

    const waveOffset = canopyXZ.dot(vec2(0.11, 0.07));
    const swayPhase = gameTime.mul(uniforms.uCanopySwaySpeed).sub(waveOffset);
    const swing = sin(swayPhase).mul(uniforms.uCanopySwayAmount);
    const sway = windVelocity.mul(swing);

    const canopyPush = lean.add(sway).mul(reach);
    this.positionNode = positionLocal.add(vec3(canopyPush.x, 0, canopyPush.y));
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
