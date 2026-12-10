import {
  abs,
  cos,
  float,
  floor,
  hue,
  instanceIndex,
  positionGeometry,
  sin,
  texture,
  uv,
  varying,
  vec2,
  vec3,
} from "three/tsl";
import {
  DoubleSide,
  InstancedMesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Vector3,
} from "three/webgpu";
import {
  ATLAS_COLUMNS,
  butterflyUniforms,
  ButterfliesCompute,
  COUNT,
} from "./ButterfliesCompute";
import { computePass } from "../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../engine/render/compute/ComputeTask";
import { createShadowOutputs } from "../../engine/render/materials/shadowOutputs";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";

export class Butterflies {
  constructor() {
    const butterfliesCompute = new ButterfliesCompute();
    const computeTask = new ComputeTask({
      label: "Butterflies",
      init: butterfliesCompute.computeInit,
      update: butterfliesCompute.computeUpdate,
    });
    computePass.add(computeTask, { phase: "simulation" });

    const geometry = new PlaneGeometry(1, 1);
    const material = new ButterfliesMaterial(butterfliesCompute);
    const mesh = new InstancedMesh(geometry, material, COUNT);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    this.debug();
  }

  update(playerPosition: Vector3) {
    butterflyUniforms.uPlayerPosition.value.copy(playerPosition);
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Butterflies",
      expanded: false,
    });
    folder.addBinding(butterflyUniforms.uDiffuseScale, "value", {
      label: "Diffuse scale",
      min: 0,
      max: 10,
    });
    folder.addBinding(butterflyUniforms.uSize, "value", {
      label: "Size",
      min: 0.1,
      max: 1.5,
    });
    folder.addBinding(butterflyUniforms.uSpeed, "value", {
      label: "Speed",
      min: 0,
      max: 4,
    });
  }
}

class ButterfliesMaterial extends MeshBasicNodeMaterial {
  constructor(butterfliesCompute: ButterfliesCompute) {
    super();
    this.side = DoubleSide;
    this.forceSinglePass = true;

    const data1 = butterfliesCompute.data1.element(instanceIndex);
    const data2 = butterfliesCompute.data2.element(instanceIndex);
    const data3 = butterfliesCompute.data3.element(instanceIndex);
    const center = data1.xyz;
    const wingAngle = data1.w;
    const direction = data2.xy;
    const bankAngle = data2.z;
    const sizeVariation = data2.w;
    const atlasCell = data3.x;
    const hueShift = data3.y;
    const brightness = data3.z;
    const size = butterflyUniforms.uSize.mul(sizeVariation);

    const forward = vec3(direction.x, 0, direction.y);
    const side = vec3(forward.z.negate(), 0, forward.x);
    const alongBody = positionGeometry.x.add(positionGeometry.y);
    const acrossWings = positionGeometry.x.sub(positionGeometry.y);
    const wingTipDistance = abs(acrossWings);
    const wingLiftRatio = sin(wingAngle);
    const wingSpreadRatio = cos(wingAngle);
    const bankLiftRatio = sin(bankAngle);
    const wingLift = wingTipDistance.mul(wingLiftRatio);
    const bankLift = acrossWings.mul(bankLiftRatio);
    const wingSpread = acrossWings.mul(wingSpreadRatio);
    const bodyLength = alongBody.mul(size);
    const totalLift = wingLift.add(bankLift).mul(size);
    const spreadLength = wingSpread.mul(size);
    const bodyOffset = forward.mul(bodyLength);
    const liftOffset = vec3(0, totalLift, 0);
    const spreadOffset = side.mul(spreadLength);
    this.positionNode = center
      .add(bodyOffset)
      .add(liftOffset)
      .add(spreadOffset);

    const atlasColumn = atlasCell.mod(ATLAS_COLUMNS);
    const atlasRowIndex = atlasCell.div(ATLAS_COLUMNS);
    const atlasRow = floor(atlasRowIndex);
    const atlasCellOffset = vec2(atlasColumn, atlasRow);
    const planeUv = uv();
    const imageV = float(1).sub(planeUv.y);
    const imageUv = vec2(planeUv.x, imageV);
    const cellUv = imageUv.add(atlasCellOffset).div(ATLAS_COLUMNS);
    const atlasUv = varying(cellUv);
    const instanceHueShift = varying(hueShift);
    const instanceBrightness = varying(brightness);
    const diffuse = texture(assets.resources.butterfliesDiffuse, atlasUv);
    const shiftedColor = hue(diffuse.rgb, instanceHueShift);
    const butterflyColor = shiftedColor
      .mul(instanceBrightness)
      .mul(butterflyUniforms.uDiffuseScale);
    const { ambient, directSun } = atmosphere.sampleLightingResponse(0.5, 0.65);
    const sunlight = butterflyColor.mul(directSun);
    this.colorNode = butterflyColor.mul(ambient).add(sunlight);
    this.mrtNode = createShadowOutputs(sunlight);
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;
  }
}
