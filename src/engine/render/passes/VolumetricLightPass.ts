import { HalfFloatType, Matrix4, Vector2, type Camera } from "three";
import { RenderTarget, type TextureNode } from "three/webgpu";
import {
  exp,
  float,
  Fn,
  Loop,
  mix,
  screenCoordinate,
  screenUV,
  texture,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { atmosphere } from "../atmosphere/Atmosphere";
import { timeOfDay } from "../../environment/TimeOfDay";
import { assets } from "../../assets/Assets";
import { stage } from "../Stage";
import { getReceiverLevel } from "../shadows/pages/VSMClipmap";
import type { VSMPass } from "../shadows/VSMPass";
import { TexturePass } from "./TexturePass";
import { renderDevice } from "../RenderDevice";

const RESOLUTION_SCALE = 0.125;
const STEP_COUNT = 4;
const DENSITY = 0.01;
const ANISOTROPY = 0.6;
const MAX_DISTANCE = 80;
const SEARCH_DISTANCE_SCALE = 4;
const HISTORY_WEIGHT = 0.9;
const JITTER_FRAMES = 64;
const JITTER_TEXEL_STRIDE = new Vector2(59, 97);
const NOISE_ATLAS_TEXELS = 512;

export class VolumetricLightPass {
  readonly output: TextureNode;
  private readonly jitterOffset = uniform(new Vector2());
  private readonly previousViewProjection = uniform(new Matrix4());
  private readonly historyWeight = uniform(0);
  private readonly light: TexturePass;
  private readonly history = new RenderTarget(1, 1, {
    type: HalfFloatType,
    depthBuffer: false,
  });
  private readonly viewProjection = new Matrix4();
  private camera?: Camera;
  private jumpRevision = -1;
  private frame = 0;

  constructor(private readonly vsmPass: VSMPass) {
    this.light = new TexturePass("Volumetric light", this.computeLight(), {
      scale: RESOLUTION_SCALE,
    });
    this.output = this.light.output;
  }

  render() {
    const camera = stage.renderCamera;
    const { jumpRevision } = timeOfDay;
    const isSameView =
      camera === this.camera && jumpRevision === this.jumpRevision;
    this.camera = camera;
    this.jumpRevision = jumpRevision;
    this.historyWeight.value = isSameView ? HISTORY_WEIGHT : 0;
    this.previousViewProjection.value.copy(this.viewProjection);
    this.viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    this.frame = (this.frame + 1) % JITTER_FRAMES;
    this.jitterOffset.value
      .copy(JITTER_TEXEL_STRIDE)
      .multiplyScalar(this.frame);

    this.light.render();
    const { x, y } = this.light.size;
    this.history.setSize(x, y);
    renderDevice.renderer.copyTextureToTexture(
      this.output.value,
      this.history.texture,
    );
  }

  dispose() {
    this.light.dispose();
    this.history.dispose();
  }

  private computeLight = Fn(() => {
    const { depth, worldPosition, viewDistance } =
      this.vsmPass.sampler.getReceiver(screenUV);
    const { cameraPosition } = this.vsmPass.clipmap;
    const rayDirection = worldPosition.sub(cameraPosition).normalize().toVar();
    const isSky = depth.greaterThanEqual(1);
    const surfaceDistance = viewDistance.min(MAX_DISTANCE);
    const rayLength = isSky.select(MAX_DISTANCE, surfaceDistance);
    const stepLength = rayLength.div(STEP_COUNT).toVar();
    const jitterCoordinate = screenCoordinate.xy.add(this.jitterOffset);
    const jitterTexel = uvec2(jitterCoordinate).mod(NOISE_ATLAS_TEXELS);
    const noiseAtlas = texture(assets.resources.noiseAtlas);
    const jitter = noiseAtlas.load(jitterTexel).b.toVar();
    const stepTransmittance = exp(stepLength.mul(-DENSITY)).toVar();
    const stepScattering = float(1).sub(stepTransmittance).toVar();
    const transmittance = float(1).toVar();
    const scattering = float(0).toVar();
    Loop(STEP_COUNT, ({ i }) => {
      const stepDistance = float(i).add(jitter).mul(stepLength);
      const stepOffset = rayDirection.mul(stepDistance);
      const stepPosition = cameraPosition.add(stepOffset).toVar();
      const searchDistance = stepDistance.mul(SEARCH_DISTANCE_SCALE);
      const level = getReceiverLevel(searchDistance);
      const shadow = this.vsmPass.sampler.sampleSunVisibility(
        stepPosition,
        level,
      );
      const sunlightThroughClouds =
        atmosphere.sunlightThroughClouds(stepPosition);
      const stepLight = transmittance.mul(stepScattering).mul(shadow);
      scattering.addAssign(stepLight.mul(sunlightThroughClouds));
      transmittance.mulAssign(stepTransmittance);
    });

    const g = ANISOTROPY;
    const cosTheta = rayDirection.dot(atmosphere.sunDirection);
    const phaseFalloff = float(1 + g * g)
      .sub(cosTheta.mul(2 * g))
      .pow(1.5);
    const phase = float((1 - g * g) / (4 * Math.PI)).div(phaseFalloff);
    const radiance = atmosphere.sunRadiance.mul(phase).mul(scattering);
    const light = vec4(radiance, 1);

    const worldPoint = vec4(worldPosition, 1);
    const previousClip = this.previousViewProjection.mul(worldPoint);
    const previousNdc = previousClip.xy.div(previousClip.w);
    const previousUv = previousNdc.mul(vec2(0.5, -0.5)).add(0.5).toVar();
    const uvMin = previousUv.x.min(previousUv.y);
    const uvMax = previousUv.x.max(previousUv.y);
    const isOnScreen = uvMin.greaterThanEqual(0).and(uvMax.lessThanEqual(1));
    const isInFront = previousClip.w.greaterThan(0);
    const isHistoryVisible = isInFront.and(isOnScreen);
    const historyWeight = isHistoryVisible.select(this.historyWeight, 0);
    const history = texture(this.history.texture, previousUv).level(float(0));
    return mix(light, history, historyWeight);
  });
}
