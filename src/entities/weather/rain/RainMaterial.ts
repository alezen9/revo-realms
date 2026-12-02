import {
  cameraPosition,
  float,
  hash,
  instanceIndex,
  mix,
  positionGeometry,
  smoothstep,
  uv,
  vec3,
} from "three/tsl";
import { DoubleSide, MeshBasicNodeMaterial } from "three/webgpu";
import { uniforms as weatherUniforms } from "../weatherConfig";
import { config, uniforms } from "./rainConfig";
import type { RainCompute } from "./RainCompute";
import { computeDropFallSpeed } from "./rainDrop";
import {
  computeEdgeFade,
  computeSceneFade,
  computeSkyBrightness,
} from "./rainShading";

const { POOL_SIZE, DROP_STRETCH_VARIATION, DROP_WIDTH, BEND_HEIGHT_IN_METERS } =
  config;
const MIN_DROP_STRETCH = 1 - DROP_STRETCH_VARIATION;
const MAX_DROP_STRETCH = 1 + DROP_STRETCH_VARIATION;

export class RainMaterial extends MeshBasicNodeMaterial {
  constructor(compute: RainCompute) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.depthTest = false;
    this.side = DoubleSide;

    const drop = compute.data1.element(instanceIndex);
    const dropIndex = compute.data2.element(instanceIndex);
    const position = drop.xyz;
    const bendProgress = drop.w;
    const corner = positionGeometry.xy;
    const toCamera = cameraPosition.sub(position);
    const viewDistance = toCamera.length();
    const viewDirection = toCamera.div(viewDistance);
    const pixelSize = viewDistance.mul(weatherUniforms.uPixelAngle);

    const fallSpeed = computeDropFallSpeed(dropIndex);
    // the path offset is bend * (1 - groundShare^2), so its rate grows toward the ground
    const groundShare = float(1).sub(bendProgress);
    const driftRate = groundShare
      .mul(2)
      .mul(fallSpeed)
      .div(BEND_HEIGHT_IN_METERS);
    const driftVelocity = uniforms.uBend.mul(driftRate);
    const fallVelocity = fallSpeed.negate();
    const velocity = vec3(driftVelocity.x, fallVelocity, driftVelocity.y);
    const direction = velocity.normalize();
    const stretchSeed = dropIndex.add(POOL_SIZE * 5);
    const stretchRoll = hash(stretchSeed);
    const dropStretch = mix(MIN_DROP_STRETCH, MAX_DROP_STRETCH, stretchRoll);
    const streakLength = uniforms.uStreakLength
      .mul(uniforms.uStretch)
      .mul(dropStretch);
    const streakWidth = pixelSize.max(DROP_WIDTH);
    const streakSide = direction.cross(viewDirection).normalize();
    const alongDistance = corner.y.sub(0.5).mul(streakLength);
    const acrossDistance = corner.x.mul(streakWidth);
    const alongOffset = direction.mul(alongDistance);
    const acrossOffset = streakSide.mul(acrossDistance);
    this.positionNode = position.add(alongOffset).add(acrossOffset);

    const coverage = streakWidth.reciprocal().mul(DROP_WIDTH).toVarying();
    const edgeFade = computeEdgeFade(drop.xz).toVarying();
    const quadUv = uv();
    const acrossCenter = quadUv.x.mul(2).sub(1).abs();
    const streakProfile = acrossCenter.oneMinus();
    const tailFade = smoothstep(0, 0.3, quadUv.y);
    const sceneFade = computeSceneFade(0);

    const skyBrightness = computeSkyBrightness();
    this.colorNode = vec3(skyBrightness);
    this.opacityNode = streakProfile
      .mul(tailFade)
      .mul(coverage)
      .mul(edgeFade)
      .mul(sceneFade)
      .mul(uniforms.uOpacity);
  }
}
