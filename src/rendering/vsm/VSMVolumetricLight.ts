import { HalfFloatType, Matrix4, Vector2, type Camera, type Texture } from "three";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import {
  exp,
  float,
  Fn,
  If,
  Loop,
  mix,
  screenCoordinate,
  screenUV,
  texture,
  textureSize,
  uniform,
  uvec2,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Atmosphere } from "../atmosphere/Atmosphere";
import type { VSMClipmap } from "./pages/VSMClipmap";
import { getReceiverLevel } from "./pages/VSMClipmap";
import type { VSMSampler } from "./sampling/VSMSampler";

type FloatNode = Node<"float">;

const STEP_COUNT = 4;
const RESOLUTION_SCALE = 0.125;
const HISTORY_WEIGHT = 0.9;
const JITTER_FRAMES = 64;
const JITTER_TEXEL_STRIDE = new Vector2(59, 97);
const SEARCH_DISTANCE_SCALE = 4;

const getHenyeyGreenstein = Fn<
  [cosTheta: FloatNode, anisotropy: FloatNode],
  FloatNode
>(([cosTheta, anisotropy]) => {
  const anisotropySquared = anisotropy.mul(anisotropy);
  const numerator = float(1).sub(anisotropySquared);
  const denominatorBase = float(1)
    .add(anisotropySquared)
    .sub(anisotropy.mul(cosTheta).mul(2));
  const denominator = denominatorBase.pow(1.5).mul(4 * Math.PI);
  return numerator.div(denominator);
});

const createHistoryTarget = () =>
  new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

export class VSMVolumetricLight {
  private readonly intensity = uniform(1);
  private readonly density = uniform(0.01);
  private readonly anisotropy = uniform(0.6);
  private readonly maxDistance = uniform(80);
  private readonly jitterOffset = uniform(new Vector2());
  private readonly previousViewProjection = uniform(new Matrix4());
  private readonly historyWeight = uniform(0);
  private renderer: WebGPURenderer;
  private camera: Camera;
  private clipmap: VSMClipmap;
  private sampler: VSMSampler;
  private atmosphere: Atmosphere;
  private readonly noiseAtlas: TextureNode;
  private historyTargets = [createHistoryTarget(), createHistoryTarget()];
  private history: TextureNode;
  private resolved: TextureNode;
  private readonly volumetricMaterial = new NodeMaterial();
  private volumetricQuad: QuadMesh;
  private drawingBufferSize = new Vector2();
  private viewProjection = new Matrix4();
  private frame = 0;
  private historyClockRevision = -1;

  constructor(
    renderer: WebGPURenderer,
    camera: Camera,
    clipmap: VSMClipmap,
    sampler: VSMSampler,
    atmosphere: Atmosphere,
    noiseAtlas: Texture,
  ) {
    this.renderer = renderer;
    this.camera = camera;
    this.clipmap = clipmap;
    this.sampler = sampler;
    this.atmosphere = atmosphere;
    this.noiseAtlas = texture(noiseAtlas);
    const [current, previous] = this.historyTargets;
    this.resolved = texture(current.texture);
    this.history = texture(previous.texture);
    const { volumetricMaterial } = this;
    volumetricMaterial.name = "Volumetric light";
    volumetricMaterial.fragmentNode = this.computeVolumetricLight();
    this.volumetricQuad = new QuadMesh(volumetricMaterial);
    this.volumetricQuad.name = "Volumetric light";
  }

  setCamera(camera: Camera) {
    if (camera === this.camera) return;
    this.camera = camera;
    this.historyClockRevision = -1;
  }

  dispose() {
    this.volumetricMaterial.dispose();
    for (const target of this.historyTargets) target.dispose();
  }

  apply = Fn<[sceneColor: Node<"vec4">], Node<"vec4">>(([sceneColor]) => {
    return sceneColor.add(vec4(this.sample(), 0));
  });

  sample = Fn<[], Node<"vec3">>(() => {
    return this.resolved.sample(screenUV).rgb;
  });

  render() {
    const { camera } = this;
    this.previousViewProjection.value.copy(this.viewProjection);
    this.viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    this.frame = (this.frame + 1) % JITTER_FRAMES;
    this.jitterOffset.value.copy(JITTER_TEXEL_STRIDE).multiplyScalar(this.frame);

    const [current, previous] = this.historyTargets;
    this.renderer.getDrawingBufferSize(this.drawingBufferSize);
    const width = Math.max(
      1,
      Math.floor(this.drawingBufferSize.x * RESOLUTION_SCALE),
    );
    const height = Math.max(
      1,
      Math.floor(this.drawingBufferSize.y * RESOLUTION_SCALE),
    );
    const { clockRevision } = this.atmosphere;
    const hasValidHistory =
      this.historyClockRevision === clockRevision &&
      previous.width === width &&
      previous.height === height;
    this.historyWeight.value = hasValidHistory ? HISTORY_WEIGHT : 0;
    current.setSize(width, height);
    this.history.value = previous.texture;
    const previousRenderTarget = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(current);
    try {
      this.volumetricQuad.render(this.renderer);
    } finally {
      this.renderer.setRenderTarget(previousRenderTarget);
    }
    this.resolved.value = current.texture;
    this.historyTargets.reverse();
    this.historyClockRevision = clockRevision;
  }

  private computeInScattering = Fn<
    [depth: FloatNode, worldPosition: Node<"vec3">, viewDistance: FloatNode],
    Node<"vec3">
  >(([depth, worldPosition, viewDistance]) => {
    const { cameraPosition } = this.clipmap;
    const rayDirection = worldPosition.sub(cameraPosition).normalize().toVar();
    const isSky = depth.greaterThanEqual(1);
    const surfaceDistance = mix(viewDistance, this.maxDistance, float(isSky));
    const rayLength = surfaceDistance.min(this.maxDistance).toVar();
    const stepLength = rayLength.div(STEP_COUNT).toVar();
    const jitterTexel = uvec2(screenCoordinate.xy.add(this.jitterOffset)).mod(
      textureSize(this.noiseAtlas),
    );
    const jitter = this.noiseAtlas.load(jitterTexel).b.toVar();
    const stepTransmittance = exp(
      this.density.mul(stepLength).negate(),
    ).toVar();
    const stepScattering = float(1).sub(stepTransmittance).toVar();
    const transmittance = float(1).toVar();
    const scattering = float(0).toVar();
    Loop(STEP_COUNT, ({ i }) => {
      const stepDistance = float(i).add(jitter).mul(stepLength);
      const stepPosition = cameraPosition
        .add(rayDirection.mul(stepDistance))
        .toVar();
      const level = getReceiverLevel(stepDistance.mul(SEARCH_DISTANCE_SCALE));
      const terrainVisibility = this.sampler.sampleSunVisibility(
        stepPosition,
        level,
      );
      const cloudVisibility = this.atmosphere.cloudVisibility(stepPosition);
      scattering.addAssign(
        transmittance
          .mul(stepScattering)
          .mul(terrainVisibility)
          .mul(cloudVisibility),
      );
      transmittance.mulAssign(stepTransmittance);
    });
    const cosTheta = rayDirection.dot(this.atmosphere.sunDirection);
    const phase = getHenyeyGreenstein(cosTheta, this.anisotropy);
    return this.atmosphere.sunRadiance
      .mul(phase)
      .mul(scattering)
      .mul(this.intensity);
  });

  private computeVolumetricLight = Fn<[], Node<"vec4">>(() => {
    const { depth, worldPosition, viewDistance } =
      this.sampler.getReceiver(screenUV);
    const inScattering = vec3(0).toVar();
    If(this.atmosphere.sunIntensity.greaterThan(0), () => {
      inScattering.assign(
        this.computeInScattering(depth, worldPosition, viewDistance),
      );
    });
    const current = vec4(inScattering, 1).toVar();
    const previousClip = this.previousViewProjection.mul(
      vec4(worldPosition, 1),
    );
    const previousNdc = previousClip.xy.div(previousClip.w);
    const previousUv = vec2(
      previousNdc.x.mul(0.5).add(0.5),
      previousNdc.y.mul(-0.5).add(0.5),
    ).toVar();
    const uvMinimum = previousUv.x.min(previousUv.y);
    const uvMaximum = previousUv.x.max(previousUv.y);
    const isOnScreen = uvMinimum
      .greaterThanEqual(0)
      .and(uvMaximum.lessThanEqual(1));
    const canSampleHistory = this.historyWeight
      .greaterThan(0)
      .and(previousClip.w.greaterThan(0))
      .and(isOnScreen);
    If(canSampleHistory, () => {
      const history = this.history.sample(previousUv).level(float(0));
      current.assign(mix(current, history, this.historyWeight));
    });
    return current;
  });
}
