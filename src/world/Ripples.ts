import { HalfFloatType, RepeatWrapping, Vector2, type Vector3 } from "three";
import {
  float,
  Fn,
  instanceIndex,
  smoothstep,
  step,
  texture,
  textureStore,
  uniform,
  uvec2,
  vec2,
  vec4,
} from "three/tsl";
import { type Node, StorageTexture } from "three/webgpu";
import { player } from "./player/Player";
import { playerConfig } from "./player/playerConfig";
import { uGameDeltaTimeInSeconds } from "../engine/loop/gameTime";
import { debugPanel } from "../engine/debug/DebugPanel";
import { framePipeline } from "../engine/render/FramePipeline";
import { pipelineWarmup } from "../engine/render/PipelineWarmup";
import { renderDevice } from "../engine/render/RenderDevice";

const CELLS_PER_SIDE = 256;
const METERS_PER_CELL = 0.125;
const MAP_SIZE_IN_METERS = CELLS_PER_SIDE * METERS_PER_CELL;
const REACH_IN_METERS = MAP_SIZE_IN_METERS / 2;
const FULL_WAVES_IN_METERS = REACH_IN_METERS - 2;
const STEP_SECONDS = 1 / 60;
const MAX_STEPS_PER_FRAME = 4;
const SPLASH_RADIUS_IN_METERS = 0.3;

const settings = {
  strength: 0.12,
  speed: 1.8,
  lifetime: 3,
  splashStrength: 1,
};

const uniforms = {
  uPlayerDip: uniform(0),
  uPreviousPlayerDip: uniform(0),
  uPreviousPlayerXZ: uniform(new Vector2()),
  uPlayerStrength: uniform(0),
  uSplashXZ: uniform(new Vector2()),
  uSplashStrength: uniform(0),
  uStiffness: uniform(0),
  uDamping: uniform(1),
};

export class Ripples {
  private readonly maps = [createMap(), createMap()];
  private readonly steps = [
    createStep(this.maps[0], this.maps[1]),
    createStep(this.maps[1], this.maps[0]),
  ];
  private readonly latestMap = texture(this.maps[0]);
  private latestIndex = 0;
  private unsteppedSeconds = 0;
  private pendingSplashStrength = 0;

  constructor() {
    framePipeline.setPass("water-ripples", this);
    pipelineWarmup.registerTask({ prepare: this.compile, restore: () => {} });
    this.debug();
  }

  sampleHeight = Fn<[worldXZ: Node<"vec2">], Node<"float">>(
    ([worldXZ]) => this.sample(worldXZ).r,
  );

  sampleSlope = Fn<[worldXZ: Node<"vec2">], Node<"vec2">>(
    ([worldXZ]) => this.sample(worldXZ).ba,
  );

  private sample = Fn<[worldXZ: Node<"vec2">], Node<"vec4">>(([worldXZ]) => {
    const mapUv = worldXZ.div(MAP_SIZE_IN_METERS);
    const waves = this.latestMap.sample(mapUv).level(float(0));
    const playerDistance = worldXZ.distance(player.uPosition.xz);
    const isInReach = step(playerDistance, REACH_IN_METERS);
    return waves.mul(isInReach);
  });

  splash({ x, z }: Vector3) {
    uniforms.uSplashXZ.value.set(x, z);
    this.pendingSplashStrength = settings.splashStrength;
  }

  render() {
    this.unsteppedSeconds += uGameDeltaTimeInSeconds.value;
    const dueSteps = Math.floor(this.unsteppedSeconds / STEP_SECONDS);
    if (dueSteps === 0) return;
    this.unsteppedSeconds -= dueSteps * STEP_SECONDS;
    const stepCount = Math.min(dueSteps, MAX_STEPS_PER_FRAME);

    const { x, y, z } = player.position;
    const { WATER_SURFACE_Y_IN_METERS } = playerConfig;
    const playerBottomY = y - player.radius;
    const { strength, speed, lifetime } = settings;
    const cellsPerStep = (speed * STEP_SECONDS) / METERS_PER_CELL;
    uniforms.uStiffness.value = cellsPerStep ** 2;
    uniforms.uDamping.value = Math.exp(-STEP_SECONDS / lifetime);
    uniforms.uPlayerDip.value = WATER_SURFACE_Y_IN_METERS - playerBottomY;
    uniforms.uPlayerStrength.value = strength / stepCount;
    uniforms.uSplashStrength.value = this.pendingSplashStrength / stepCount;
    this.pendingSplashStrength = 0;

    for (let index = 0; index < stepCount; index++) {
      renderDevice.renderer.compute(this.steps[this.latestIndex]);
      this.latestIndex = 1 - this.latestIndex;
    }
    this.latestMap.value = this.maps[this.latestIndex];

    uniforms.uPreviousPlayerXZ.value.set(x, z);
    uniforms.uPreviousPlayerDip.value = uniforms.uPlayerDip.value;
  }

  private compile = () => renderDevice.renderer.compileComputeAsync(this.steps);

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
    folder.addBinding(settings, "splashStrength", {
      label: "Splash strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
  }
}

export let ripples: Ripples;

export const initRipples = () => {
  ripples = new Ripples();
};

const createMap = () => {
  const map = new StorageTexture(CELLS_PER_SIDE, CELLS_PER_SIDE);
  map.type = HalfFloatType;
  map.wrapS = RepeatWrapping;
  map.wrapT = RepeatWrapping;
  map.generateMipmaps = false;
  return map;
};

const createStep = (latestMap: StorageTexture, nextMap: StorageTexture) => {
  const latest = texture(latestMap);
  return Fn(() => {
    const column = instanceIndex.mod(CELLS_PER_SIDE).toVar();
    const row = instanceIndex.div(CELLS_PER_SIDE).toVar();
    const westColumn = column.add(CELLS_PER_SIDE - 1).mod(CELLS_PER_SIDE);
    const eastColumn = column.add(1).mod(CELLS_PER_SIDE);
    const northRow = row.add(CELLS_PER_SIDE - 1).mod(CELLS_PER_SIDE);
    const southRow = row.add(1).mod(CELLS_PER_SIDE);
    const westHeight = latest.load(uvec2(westColumn, row)).r.toVar();
    const eastHeight = latest.load(uvec2(eastColumn, row)).r.toVar();
    const northHeight = latest.load(uvec2(column, northRow)).r.toVar();
    const southHeight = latest.load(uvec2(column, southRow)).r.toVar();
    const cell = uvec2(column, row).toVar();
    const heights = latest.load(cell).toVar();
    const height = heights.r;
    const previousHeight = heights.g;

    const cellXZ = vec2(cell).add(0.5).mul(METERS_PER_CELL);
    const playerXZ = player.uPosition.xz;
    const offset = cellXZ.sub(playerXZ);
    const mapsAway = offset.div(MAP_SIZE_IN_METERS).round();
    const fromPlayer = offset.sub(mapsAway.mul(MAP_SIZE_IN_METERS)).toVar();
    const worldXZ = playerXZ.add(fromPlayer).toVar();

    const playerRadius = float(player.radius);
    const playerDepth = getSubmergedDepth(
      fromPlayer,
      playerRadius,
      uniforms.uPlayerDip,
    );
    const previousPlayerDepth = getSubmergedDepth(
      worldXZ.sub(uniforms.uPreviousPlayerXZ),
      playerRadius,
      uniforms.uPreviousPlayerDip,
    );
    const splashRadius = float(SPLASH_RADIUS_IN_METERS);
    const splashDepth = getSubmergedDepth(
      worldXZ.sub(uniforms.uSplashXZ),
      splashRadius,
      splashRadius,
    );
    const playerPush = playerDepth
      .sub(previousPlayerDepth)
      .mul(uniforms.uPlayerStrength);
    const splashPush = splashDepth.mul(uniforms.uSplashStrength);

    const westEast = westHeight.add(eastHeight);
    const northSouth = northHeight.add(southHeight);
    const neighborHeights = westEast.add(northSouth);
    const pull = neighborHeights.sub(height.mul(4)).mul(uniforms.uStiffness);
    const momentum = height.sub(previousHeight);
    const calming = smoothstep(
      REACH_IN_METERS,
      FULL_WAVES_IN_METERS,
      fromPlayer.length(),
    );
    const nextHeight = height
      .add(momentum)
      .add(pull)
      .sub(playerPush)
      .sub(splashPush)
      .mul(uniforms.uDamping)
      .mul(calming);

    const slopeX = westHeight.sub(eastHeight);
    const slopeZ = southHeight.sub(northHeight);
    const slope = vec2(slopeX, slopeZ).div(2 * METERS_PER_CELL);
    const nextWaves = vec4(nextHeight, height, slope);
    textureStore(nextMap, cell, nextWaves).toWriteOnly();
  })()
    .compute(CELLS_PER_SIDE * CELLS_PER_SIDE)
    .setName("Ripples");
};

const getSubmergedDepth = Fn<
  [fromBody: Node<"vec2">, bodyRadius: Node<"float">, bodyDip: Node<"float">],
  Node<"float">
>(([fromBody, bodyRadius, bodyDip]) => {
  const distanceSquared = fromBody.dot(fromBody);
  const radiusSquared = bodyRadius.mul(bodyRadius);
  const halfHeight = radiusSquared.sub(distanceSquared).max(0).sqrt();
  const undersideLift = bodyRadius.sub(halfHeight);
  const bodyHeight = halfHeight.mul(2);
  return bodyDip.sub(undersideLift).clamp(0, bodyHeight);
});
