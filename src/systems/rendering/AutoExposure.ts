import {
  exp,
  float,
  Fn,
  If,
  instancedArray,
  invocationLocalIndex,
  log,
  Loop,
  mix,
  select,
  uniform,
  vec2,
  vec3,
  workgroupArray,
  workgroupBarrier,
} from "three/tsl";
import type { TextureNode } from "three/webgpu";
import type { DebugFolder } from "../debug/DebugPanel";

const WORKGROUP_SIZE = 256;
const SAMPLES_PER_SIDE = 64;
const SAMPLES_PER_THREAD =
  (SAMPLES_PER_SIDE * SAMPLES_PER_SIDE) / WORKGROUP_SIZE;
const SAMPLE_COUNT = SAMPLES_PER_SIDE * SAMPLES_PER_SIDE;
const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const MIN_LUMINANCE = 1e-4;
const MIN_EXPOSURE = 0.05;
const MAX_EXPOSURE = 12;
const BRIGHTENING_PER_SECOND = 1.2;
const DARKENING_PER_SECOND = 3;

export class AutoExposure {
  readonly uKey = uniform(0.18);
  readonly uDelta = uniform(0);
  // exposure the scene was last rendered with
  readonly data1 = instancedArray(new Float32Array([1]), "float");
  readonly computeUpdate;
  private sceneHdr: TextureNode;
  private logLuminances = workgroupArray("float", WORKGROUP_SIZE);

  constructor(sceneHdr: TextureNode) {
    this.sceneHdr = sceneHdr;
    this.data1.value.name = "autoExposure.exposure";
    this.computeUpdate = Fn(this.measure)().compute(WORKGROUP_SIZE, [
      WORKGROUP_SIZE,
    ]);
    this.computeUpdate.name = "Auto exposure";
  }

  get exposure() {
    return this.data1.element(0);
  }

  debugExposure(folder: DebugFolder) {
    folder.addBinding(this.uKey, "value", {
      label: "Exposure key",
      min: 0.02,
      max: 1,
      step: 0.01,
    });
  }

  private measure = () => {
    const thread = invocationLocalIndex;
    const previousExposure = this.exposure;
    const threadLogSum = float(0).toVar();
    Loop({ type: "uint", start: 0, end: SAMPLES_PER_THREAD }, ({ i }) => {
      const sampleIndex = thread.mul(SAMPLES_PER_THREAD).add(i);
      const column = sampleIndex.mod(SAMPLES_PER_SIDE);
      const row = sampleIndex.div(SAMPLES_PER_SIDE);
      const cell = vec2(float(column), float(row));
      const sampleUv = cell.add(0.5).div(SAMPLES_PER_SIDE);
      const exposedColor = this.sceneHdr.sample(sampleUv).level(float(0)).rgb;
      const exposedLuminance = exposedColor.dot(LUMINANCE_WEIGHTS);
      const luminance = exposedLuminance.div(previousExposure);
      const logLuminance = log(luminance.max(MIN_LUMINANCE));
      threadLogSum.addAssign(logLuminance);
    });
    this.logLuminances.element<"float">(thread).assign(threadLogSum);
    workgroupBarrier();

    If(thread.equal(0), () => {
      const logSum = float(0).toVar();
      Loop({ type: "uint", start: 0, end: WORKGROUP_SIZE }, ({ i }) => {
        const threadLog = this.logLuminances.element<"float">(i);
        logSum.addAssign(threadLog);
      });
      const averageLog = logSum.div(SAMPLE_COUNT);
      const averageLuminance = exp(averageLog);
      const targetExposure = this.uKey
        .div(averageLuminance)
        .clamp(MIN_EXPOSURE, MAX_EXPOSURE);
      const isBrightening = targetExposure.greaterThan(previousExposure);
      const adaptationRate = select(
        isBrightening,
        float(BRIGHTENING_PER_SECOND),
        float(DARKENING_PER_SECOND),
      );
      const decay = exp(adaptationRate.mul(this.uDelta).negate());
      const blend = float(1).sub(decay);
      const exposure = mix(previousExposure, targetExposure, blend);
      this.exposure.assign(exposure);
    });
  };
}
