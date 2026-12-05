import { HalfFloatType, Matrix4, Vector2, type Camera } from "three";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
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
import { assets } from "../../assets/Assets";
import type { VSMClipmap } from "./pages/VSMClipmap";
import { getReceiverLevel } from "./pages/VSMClipmap";
import type { VSMSampler } from "./sampling/VSMSampler";

type FloatNode = Node<"float">;

const STEP_COUNT = 4;
const RESOLUTION_SCALE = 0.125;
const HISTORY_WEIGHT = 0.9;
const JITTER_FRAMES = 64;
const JITTER_TEXEL_STRIDE = new Vector2(59, 97);
const NOISE_ATLAS_TEXELS = 512;
const SEARCH_DISTANCE_SCALE = 4;
const DENSITY = 0.01;
const ANISOTROPY = 0.6;
const MAX_DISTANCE = 80;

const getHenyeyGreenstein = Fn<[cosTheta: FloatNode], FloatNode>(
  ([cosTheta]) => {
    const g = ANISOTROPY;
    const denominator = float(1 + g * g)
      .sub(cosTheta.mul(2 * g))
      .pow(1.5);
    return float((1 - g * g) / (4 * Math.PI)).div(denominator);
  },
);

const createHistoryTarget = () =>
  new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });

export class VSMVolumetricLight {
  private readonly jitterOffset = uniform(new Vector2());
  private readonly previousViewProjection = uniform(new Matrix4());
  private readonly historyWeight = uniform(0);
  private readonly noiseAtlas = texture(assets.resources.noiseAtlas);
  private historyTargets = [createHistoryTarget(), createHistoryTarget()];
  private history = texture(this.historyTargets[1].texture);
  private resolved = texture(this.historyTargets[0].texture);
  private readonly volumetricMaterial = new NodeMaterial();
  private volumetricQuad = new QuadMesh(this.volumetricMaterial);
  private drawingBufferSize = new Vector2();
  private viewProjection = new Matrix4();
  private frame = 0;
  private historyClockRevision = -1;

  constructor(
    private readonly renderer: WebGPURenderer,
    private camera: Camera,
    private readonly clipmap: VSMClipmap,
    private readonly sampler: VSMSampler,
  ) {
    this.volumetricMaterial.name = "Volumetric light";
    this.volumetricMaterial.fragmentNode = this.computeVolumetricLight();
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

  apply = Fn<[sceneColor: Node<"vec4">], Node<"vec4">>(([sceneColor]) =>
    sceneColor.add(vec4(this.sample(), 0)),
  );

  sample = Fn<[], Node<"vec3">>(() => this.resolved.sample(screenUV).rgb);

  render() {
    const { camera, renderer } = this;
    this.previousViewProjection.value.copy(this.viewProjection);
    this.viewProjection.multiplyMatrices(
      camera.projectionMatrix,
      camera.matrixWorldInverse,
    );
    this.frame = (this.frame + 1) % JITTER_FRAMES;
    this.jitterOffset.value
      .copy(JITTER_TEXEL_STRIDE)
      .multiplyScalar(this.frame);

    const [current, previous] = this.historyTargets;
    const { x, y } = renderer.getDrawingBufferSize(this.drawingBufferSize);
    const width = Math.max(1, Math.floor(x * RESOLUTION_SCALE));
    const height = Math.max(1, Math.floor(y * RESOLUTION_SCALE));
    const { clockRevision } = atmosphere;
    const hasValidHistory =
      this.historyClockRevision === clockRevision &&
      previous.width === width &&
      previous.height === height;
    this.historyWeight.value = hasValidHistory ? HISTORY_WEIGHT : 0;
    this.historyClockRevision = clockRevision;

    current.setSize(width, height);
    this.history.value = previous.texture;
    const previousRenderTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(current);
    this.volumetricQuad.render(renderer);
    renderer.setRenderTarget(previousRenderTarget);
    this.resolved.value = current.texture;
    this.historyTargets.reverse();
  }

  private computeInScattering = Fn<
    [depth: FloatNode, worldPosition: Node<"vec3">, viewDistance: FloatNode],
    Node<"vec3">
  >(([depth, worldPosition, viewDistance]) => {
    const { cameraPosition } = this.clipmap;
    const rayDirection = worldPosition.sub(cameraPosition).normalize().toVar();
    const isSky = depth.greaterThanEqual(1);
    const rayLength = isSky.select(
      MAX_DISTANCE,
      viewDistance.min(MAX_DISTANCE),
    );
    const stepLength = rayLength.div(STEP_COUNT).toVar();
    const jitterTexel = uvec2(screenCoordinate.xy.add(this.jitterOffset)).mod(
      NOISE_ATLAS_TEXELS,
    );
    const jitter = this.noiseAtlas.load(jitterTexel).b.toVar();
    const stepTransmittance = exp(stepLength.mul(-DENSITY)).toVar();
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
      const cloudVisibility = atmosphere.cloudVisibility(stepPosition);
      scattering.addAssign(
        transmittance
          .mul(stepScattering)
          .mul(terrainVisibility)
          .mul(cloudVisibility),
      );
      transmittance.mulAssign(stepTransmittance);
    });
    const cosTheta = rayDirection.dot(atmosphere.sunDirection);
    const phase = getHenyeyGreenstein(cosTheta);
    return atmosphere.sunRadiance.mul(phase).mul(scattering);
  });

  private computeVolumetricLight = Fn<[], Node<"vec4">>(() => {
    const { depth, worldPosition, viewDistance } =
      this.sampler.getReceiver(screenUV);
    const inScattering = this.computeInScattering(
      depth,
      worldPosition,
      viewDistance,
    );
    const previousClip = this.previousViewProjection.mul(
      vec4(worldPosition, 1),
    );
    const previousUv = previousClip.xy
      .div(previousClip.w)
      .mul(vec2(0.5, -0.5))
      .add(0.5)
      .toVar();
    const isOnScreen = previousUv.x
      .min(previousUv.y)
      .greaterThanEqual(0)
      .and(previousUv.x.max(previousUv.y).lessThanEqual(1));
    const isHistoryVisible = previousClip.w.greaterThan(0).and(isOnScreen);
    const historyWeight = isHistoryVisible.select(this.historyWeight, 0);
    const history = this.history.sample(previousUv).level(float(0));
    return mix(vec4(inScattering, 1), history, historyWeight);
  });
}
