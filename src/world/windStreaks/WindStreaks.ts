import { AdditiveBlending, DoubleSide } from "three";
import {
  cameraPosition,
  float,
  instanceIndex,
  mix,
  smoothstep,
  step,
  uv,
  vec3,
} from "three/tsl";
import {
  InstancedMesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  type Vector3,
} from "three/webgpu";
import {
  SEGMENT_COUNT,
  SPINE_POINT_COUNT,
  STREAK_COUNT,
  streakUniforms,
  WindStreaksCompute,
} from "./WindStreaksCompute";
import { wind } from "../Wind";
import { ComputeTask } from "../../engine/render/compute/ComputeTask";
import { computePass } from "../../engine/render/compute/ComputePass";
import { pipelineWarmup } from "../../engine/render/PipelineWarmup";
import { stage } from "../../engine/render/Stage";
import { eventBus } from "../../engine/events/EventBus";
import { debugPanel } from "../../engine/debug/DebugPanel";

const MAX_UPDATE_DELTA = 0.1;

export class WindStreaks {
  private readonly computeTask: ComputeTask;
  private readonly mesh: InstancedMesh;
  private elapsedSinceUpdate = 0;
  private isResetPending = false;
  private isDispatchPending = false;

  constructor() {
    const streaksCompute = new WindStreaksCompute();
    this.computeTask = new ComputeTask({
      label: "WindStreaks",
      init: streaksCompute.computeUpdate,
      update: streaksCompute.computeUpdate,
    });
    this.mesh = new InstancedMesh(
      new PlaneGeometry(1, 1, 1, SEGMENT_COUNT),
      new WindStreaksMaterial(streaksCompute),
      STREAK_COUNT,
    );
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    stage.mainScene.add(this.mesh);
    computePass.add(this.computeTask, {
      phase: "simulation",
      shouldUpdate: this.shouldDispatch,
      afterUpdate: this.finishUpdate,
    });
    pipelineWarmup.registerTask({
      prepare: this.prewarm,
      restore: this.restoreAfterPrewarm,
    });
    eventBus.on("game-wind-start", this.onWindStart);
    this.debug();
  }

  update(delta: number, playerPosition: Vector3) {
    streakUniforms.uPlayerPosition.value.copy(playerPosition);

    const isWindActive = wind.uIntensityDirectional.value > 0;
    this.mesh.visible = isWindActive;
    if (!isWindActive && !this.isResetPending) {
      this.elapsedSinceUpdate = 0;
      return;
    }

    this.elapsedSinceUpdate = Math.min(
      this.elapsedSinceUpdate + delta,
      MAX_UPDATE_DELTA,
    );
    if (!this.computeTask.canUpdate) return;

    streakUniforms.uDelta.value = this.elapsedSinceUpdate;
    streakUniforms.uReset.value = Number(this.isResetPending);
    this.isDispatchPending = true;
  }

  private prewarm = async () => {
    this.mesh.visible = true;
    await this.computeTask.init();
    this.computeTask.update();
  };

  private restoreAfterPrewarm = () => {
    this.mesh.visible = false;
    streakUniforms.uReset.value = 0;
  };

  private onWindStart = () => {
    this.isResetPending = true;
  };

  private shouldDispatch = () => this.isDispatchPending;

  private finishUpdate = () => {
    this.isDispatchPending = false;
    this.elapsedSinceUpdate = 0;
    this.isResetPending = false;
    streakUniforms.uReset.value = 0;
  };

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Wind streaks",
      expanded: false,
    });

    folder.addBinding(streakUniforms.uColor, "value", {
      label: "Color",
      view: "color",
      color: { type: "float" },
    });
    const numberBindings = [
      [streakUniforms.uSpeed, "Speed", 0, 3, 0.01],
      [streakUniforms.uHeight, "Height", 0.5, 12, 0.1],
      [streakUniforms.uWidth, "Width", 0.05, 2, 0.01],
      [streakUniforms.uCurveAmplitude, "Curve amplitude", 0, 10, 0.1],
      [streakUniforms.uCurveWavelength, "Curve wavelength", 8, 120, 1],
    ] as const;
    for (const [target, label, min, max, stepSize] of numberBindings) {
      folder.addBinding(target, "value", { label, min, max, step: stepSize });
    }
  }
}

class WindStreaksMaterial extends MeshBasicNodeMaterial {
  constructor(streaksCompute: WindStreaksCompute) {
    super();

    this.transparent = true;
    this.blending = AdditiveBlending;
    this.depthWrite = false;
    this.forceSinglePass = true;
    this.side = DoubleSide;

    const streakIndex = float(instanceIndex);
    const baseIndex = streakIndex.mul(SPINE_POINT_COUNT);
    const trailProgress = uv().y;
    const row = trailProgress.mul(SEGMENT_COUNT).round();
    const headRow = row.sub(1).max(0);
    const tailRow = row.add(1).min(SEGMENT_COUNT);
    const { data2: spinePoints } = streaksCompute;
    const point = spinePoints.element(baseIndex.add(row));
    const towardHead = spinePoints.element(baseIndex.add(headRow)).xyz;
    const towardTail = spinePoints.element(baseIndex.add(tailRow)).xyz;

    const windDirection = vec3(wind.uDirection.x, 0, wind.uDirection.y);
    const endpointDirection = windDirection.mul(-0.001);
    const incoming = point.xyz
      .sub(towardHead)
      .add(endpointDirection)
      .normalize();
    const outgoing = towardTail
      .sub(point.xyz)
      .add(endpointDirection)
      .normalize();
    const tangent = incoming.add(outgoing).normalize();
    const toCamera = cameraPosition.sub(point.xyz);
    const viewDirection = toCamera.div(toCamera.length().max(1e-5));
    const cameraSide = tangent.cross(viewDirection);
    const cameraSideLength = cameraSide.length();
    const cameraSideAxis = cameraSide.div(cameraSideLength.max(1e-5));
    const worldSide = tangent.cross(vec3(0, 1, 0)).normalize();
    const isFacingWorldSide = step(0, cameraSide.dot(worldSide));
    const alignedWorldSide = mix(
      worldSide.negate(),
      worldSide,
      isFacingWorldSide,
    );
    const sideBlend = smoothstep(0.05, 0.2, cameraSideLength);
    const sideAxis = mix(
      alignedWorldSide,
      cameraSideAxis,
      sideBlend,
    ).normalize();
    const miterCosine = tangent.dot(outgoing).abs().max(1e-3);
    const miterScale = float(1).div(miterCosine).min(1.5);
    const sideSign = uv().x.mul(2).sub(1);
    const headTaper = smoothstep(0, 0.2, trailProgress);
    const tailTaper = float(1).sub(trailProgress).pow(1.5);
    const width = streakUniforms.uWidth
      .mul(headTaper)
      .mul(tailTaper)
      .mul(miterScale);
    const sideOffset = sideAxis.mul(sideSign).mul(width);

    this.positionNode = point.xyz.add(sideOffset);

    this.colorNode = streakUniforms.uColor;

    const edgeFade = float(1).sub(smoothstep(0.08, 0.92, sideSign.abs()));
    const trailFade = float(1).sub(smoothstep(0.1, 1, trailProgress));
    const headFade = mix(0.4, 1, trailFade);
    this.opacityNode = point.w.mul(0.09).mul(edgeFade).mul(headFade);
  }
}
