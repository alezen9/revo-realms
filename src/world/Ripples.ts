import { HalfFloatType } from "three";
import {
  float,
  Fn,
  instanceIndex,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { type Node, StorageTexture } from "three/webgpu";
import {
  LAKE_CELLS_PER_SIDE,
  LAKE_METERS_PER_CELL,
  submergedDepth,
  toLakeUv,
} from "./lake/SubmergedDepth";
import { uGameDeltaTimeInSeconds } from "../engine/loop/gameTime";
import { debugPanel } from "../engine/debug/DebugPanel";
import { framePipeline } from "../engine/render/FramePipeline";
import { pipelineWarmup } from "../engine/render/PipelineWarmup";
import { renderDevice } from "../engine/render/RenderDevice";

const STEP_SECONDS = 1 / 60;
const MAX_STEPS_PER_FRAME = 4;

const settings = {
  strength: 0.12,
  speed: 1.8,
  lifetime: 3,
};

const uniforms = {
  uStrength: uniform(0),
  uStiffness: uniform(0),
  uDamping: uniform(1),
};

export class Ripples {
  // r -> height
  // g -> previous height
  // b -> slope east
  // a -> slope north
  private readonly maps = [createMap(), createMap()];
  private readonly steps = [
    createStep(this.maps[0], this.maps[1]),
    createStep(this.maps[1], this.maps[0]),
  ];
  private readonly latestMap = texture(this.maps[0]);
  private latestIndex = 0;
  private unsteppedSeconds = 0;

  constructor() {
    framePipeline.setPass(
      "water-ripples",
      this,
      framePipeline.getIsLakeVisible,
    );
    pipelineWarmup.registerTask({ prepare: this.compile, restore: () => {} });
    this.debug();
  }

  sampleHeight = Fn<[worldXZ: Node<"vec2">], Node<"float">>(([worldXZ]) => {
    const lakeUv = toLakeUv(worldXZ);
    return this.latestMap.sample(lakeUv).level(float(0)).r;
  });

  sampleSlope = Fn<[worldXZ: Node<"vec2">], Node<"vec2">>(([worldXZ]) => {
    const lakeUv = toLakeUv(worldXZ);
    return this.latestMap.sample(lakeUv).level(float(0)).ba;
  });

  render() {
    this.unsteppedSeconds += uGameDeltaTimeInSeconds.value;
    const dueSteps = Math.floor(this.unsteppedSeconds / STEP_SECONDS);
    if (dueSteps === 0) return;
    this.unsteppedSeconds -= dueSteps * STEP_SECONDS;
    const stepCount = Math.min(dueSteps, MAX_STEPS_PER_FRAME);

    const { strength, speed, lifetime } = settings;
    const cellsPerStep = (speed * STEP_SECONDS) / LAKE_METERS_PER_CELL;
    uniforms.uStiffness.value = cellsPerStep ** 2;
    uniforms.uDamping.value = Math.exp(-STEP_SECONDS / lifetime);
    uniforms.uStrength.value = strength / stepCount;

    submergedDepth.render();
    for (let index = 0; index < stepCount; index++) {
      renderDevice.renderer.compute(this.steps[this.latestIndex]);
      this.latestIndex = 1 - this.latestIndex;
    }
    this.latestMap.value = this.maps[this.latestIndex];
  }

  private compile = () => {
    submergedDepth.render();
    return renderDevice.renderer.compileComputeAsync(this.steps);
  };

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Ripples",
      expanded: false,
    });
    folder.addBinding(settings, "strength", {
      label: "Strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(settings, "speed", {
      label: "Speed (m/s)",
      min: 0.5,
      max: 5,
      step: 0.1,
    });
    folder.addBinding(settings, "lifetime", {
      label: "Lifetime (s)",
      min: 0.5,
      max: 8,
      step: 0.1,
    });
  }
}

export let ripples: Ripples;

export const initRipples = () => {
  ripples = new Ripples();
};

const createMap = () => {
  const map = new StorageTexture(LAKE_CELLS_PER_SIDE, LAKE_CELLS_PER_SIDE);
  map.type = HalfFloatType;
  map.generateMipmaps = false;
  return map;
};

// the lake is seen from below: columns go east, rows go north
const createStep = (latestMap: StorageTexture, nextMap: StorageTexture) => {
  const latest = texture(latestMap);
  return Fn(() => {
    const column = instanceIndex.mod(LAKE_CELLS_PER_SIDE);
    const row = instanceIndex.div(LAKE_CELLS_PER_SIDE);
    const cell = uvec2(column, row).toVar();
    const waves = latest.load(cell).toVar();
    const height = waves.r;
    const previousHeight = waves.g;
    const westHeight = latest.load(cell.sub(uvec2(1, 0))).r.toVar();
    const eastHeight = latest.load(cell.add(uvec2(1, 0))).r.toVar();
    const southHeight = latest.load(cell.sub(uvec2(0, 1))).r.toVar();
    const northHeight = latest.load(cell.add(uvec2(0, 1))).r.toVar();

    const depth = submergedDepth.latestMap.load(cell).r;
    const previousDepth = submergedDepth.previousMap.load(cell).r;
    const push = depth.sub(previousDepth).mul(uniforms.uStrength);

    const westEast = westHeight.add(eastHeight);
    const northSouth = northHeight.add(southHeight);
    const neighborHeights = westEast.add(northSouth);
    const pull = neighborHeights.sub(height.mul(4)).mul(uniforms.uStiffness);
    const momentum = height.sub(previousHeight);
    const nextHeight = height
      .add(momentum)
      .add(pull)
      .sub(push)
      .mul(uniforms.uDamping);

    const slopeX = westHeight.sub(eastHeight);
    const slopeZ = southHeight.sub(northHeight);
    const slope = vec2(slopeX, slopeZ).div(2 * LAKE_METERS_PER_CELL);
    const nextWaves = vec4(nextHeight, height, slope);
    textureStore(nextMap, cell, nextWaves).toWriteOnly();
  })()
    .compute(LAKE_CELLS_PER_SIDE * LAKE_CELLS_PER_SIDE)
    .setName("Ripples");
};
