import {
  abs,
  cos,
  float,
  floor,
  hue,
  instanceIndex,
  mrt,
  positionGeometry,
  sin,
  texture,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { fogDirectSun } from "../../systems/atmosphere/SceneFog";
import { DoubleSide } from "three/webgpu";
import { assets, graphics } from "../../systems";
import { WireframeBasicMaterial } from "../../systems/rendering/WireframeMaterials";
import { config, uniforms } from "./butterfliesConfig";
import type { ButterfliesCompute } from "./ButterfliesCompute";

const { ATLAS_COLUMNS } = config;

export class ButterfliesMaterial extends WireframeBasicMaterial {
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
    const size = uniforms.uSize.mul(sizeVariation);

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
      .mul(uniforms.uDiffuseScale);
    const {
      skyAmbientColor,
      groundAmbientColor,
      ambientIntensity,
      sunRadiance,
    } = graphics.atmosphere;
    const hemiRadiance = skyAmbientColor.rgb.add(groundAmbientColor.rgb);
    const ambientRadiance = hemiRadiance.mul(ambientIntensity.mul(0.5));
    const sunLight = butterflyColor.mul(sunRadiance.rgb.mul(0.65));
    this.colorNode = butterflyColor.mul(ambientRadiance).add(sunLight);
    this.mrtNode = mrt({ directSun: vec4(fogDirectSun(sunLight), 1) });
    this.opacityNode = diffuse.a;
    this.alphaTest = 0.35;
    this.alphaToCoverage = true;
  }
}
