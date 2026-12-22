import { Color, MathUtils, Vector2 } from "three";
import {
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
} from "three/webgpu";
import {
  float,
  Fn,
  instanceIndex,
  positionGeometry,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from "three/tsl";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel, type DebugFolder } from "../../../engine/debug/DebugPanel";
import { TOOLING_FLAGS } from "../../../engine/debug/toolingFlags";
import { eventBus } from "../../../engine/events/EventBus";
import { stage } from "../../../engine/render/Stage";
import { realmConfig } from "../../realmConfig";
import { sampleTerrainHeight } from "../../terrain/heightfield";

const DEBUG_GRID_SPACING_IN_METERS = 8;
const DEBUG_GRID_SIZE = realmConfig.MAP_SIZE / DEBUG_GRID_SPACING_IN_METERS;
const DEBUG_ARROW_HEIGHT_IN_METERS = 3;
const DEBUG_ARROW_LENGTH_SCALE = 0.6;

const LIGHT_BREEZE_IN_METERS_PER_SECOND = 3;
const BLOW_MIN_SPEED_IN_METERS_PER_SECOND = 18;
const BLOW_RAMP_RATE_PER_SECOND = 1.5;
const BLOW_HOLD_SECONDS = 3;
const BLOW_DECAY_RATE_PER_SECOND = 0.85;

type BlowPhase = "idle" | "ramp" | "hold" | "decay";

export class Wind {
  readonly uDirection = uniform(new Vector2(0, -1));
  // 0 in a light breeze, 1 at blow speed
  readonly uStrength = uniform(0);
  // 0 in still air, 1 from a light breeze up
  readonly uBreeze = uniform(1);
  readonly uBlowDirection = uniform(new Vector2(0, -1));
  readonly uBlowStrength = uniform(0);
  blowSpeedInMetersPerSecond = BLOW_MIN_SPEED_IN_METERS_PER_SECOND;

  private readonly uBaseVelocityXZ = uniform(new Vector2());
  private readonly uTravelOffsetXZ = uniform(new Vector2());
  private readonly uGustTileSizeInMeters = uniform(96);
  private readonly uTurbulenceTileSizeInMeters = uniform(48);
  private readonly uGustStrength = uniform(0.85);
  private readonly uTurbulenceStrength = uniform(0.6);

  private blowPhase: BlowPhase = "idle";
  private blowProgress = 0;
  private blowHoldElapsedSeconds = 0;
  private readonly rampStartVelocityXZ = new Vector2();
  private readonly breezeVelocityXZ = new Vector2();
  private readonly blowVelocityXZ = new Vector2();

  constructor() {
    if (TOOLING_FLAGS.debug) this.debug();
  }

  get isBlowing() {
    return this.blowPhase !== "idle";
  }

  get velocityXZ() {
    return this.uBaseVelocityXZ.value;
  }

  blow = (directionXZ: Vector2) => {
    this.uBlowDirection.value.copy(directionXZ);
    this.rampStartVelocityXZ.copy(this.uBaseVelocityXZ.value);
    this.blowProgress = 0;
    this.blowPhase = "ramp";
    eventBus.emit("game-wind-start");
  };

  update = (
    delta: number,
    windDirectionInRadians: number,
    windSpeedInMetersPerSecond: number,
  ) => {
    const directionX = Math.sin(windDirectionInRadians);
    const directionZ = Math.cos(windDirectionInRadians);
    this.breezeVelocityXZ
      .set(directionX, directionZ)
      .multiplyScalar(windSpeedInMetersPerSecond);

    this.blowSpeedInMetersPerSecond = Math.max(
      windSpeedInMetersPerSecond,
      BLOW_MIN_SPEED_IN_METERS_PER_SECOND,
    );
    this.blowVelocityXZ
      .copy(this.uBlowDirection.value)
      .multiplyScalar(this.blowSpeedInMetersPerSecond);
    this.updateBlow(delta);

    // the ramp starts from the old breeze velocity, so a new direction never rotates the wind
    const isRamping = this.blowPhase === "ramp";
    const fromVelocityXZ = isRamping
      ? this.rampStartVelocityXZ
      : this.breezeVelocityXZ;
    this.uBaseVelocityXZ.value.lerpVectors(
      fromVelocityXZ,
      this.blowVelocityXZ,
      this.uBlowStrength.value,
    );

    this.uTravelOffsetXZ.value.addScaledVector(
      this.uBaseVelocityXZ.value,
      delta,
    );

    const speedInMetersPerSecond = this.uBaseVelocityXZ.value.length();
    if (speedInMetersPerSecond > 0)
      this.uDirection.value
        .copy(this.uBaseVelocityXZ.value)
        .divideScalar(speedInMetersPerSecond);
    const speedAboveBreeze = Math.max(
      speedInMetersPerSecond - LIGHT_BREEZE_IN_METERS_PER_SECOND,
      0,
    );
    this.uStrength.value =
      speedAboveBreeze /
      (BLOW_MIN_SPEED_IN_METERS_PER_SECOND - LIGHT_BREEZE_IN_METERS_PER_SECOND);
    this.uBreeze.value = Math.min(
      speedInMetersPerSecond / LIGHT_BREEZE_IN_METERS_PER_SECOND,
      1,
    );
  };

  private updateBlow(delta: number) {
    if (this.blowPhase === "ramp") return this.rampBlow(delta);
    if (this.blowPhase === "hold") return this.holdBlow(delta);
    if (this.blowPhase === "decay") return this.decayBlow(delta);
  }

  private rampBlow(delta: number) {
    this.blowProgress = Math.min(
      this.blowProgress + delta * BLOW_RAMP_RATE_PER_SECOND,
      1,
    );
    this.uBlowStrength.value = MathUtils.smoothstep(this.blowProgress, 0, 1);
    if (this.blowProgress === 1) this.blowPhase = "hold";
  }

  private holdBlow(delta: number) {
    this.blowHoldElapsedSeconds += delta;
    if (this.blowHoldElapsedSeconds < BLOW_HOLD_SECONDS) return;
    this.blowHoldElapsedSeconds = 0;
    this.blowPhase = "decay";
    eventBus.emit("game-wind-end");
  }

  private decayBlow(delta: number) {
    this.blowProgress = Math.max(
      this.blowProgress - delta * BLOW_DECAY_RATE_PER_SECOND,
      0,
    );
    this.uBlowStrength.value = MathUtils.smoothstep(this.blowProgress, 0, 1);
    if (this.blowProgress === 0) this.blowPhase = "idle";
  }

  // 0 between gusts, 1 at a gust's core
  readonly sampleGust = Fn<[positionWorldXZ: Node<"vec2">], Node<"float">>(
    ([positionWorldXZ]) => {
      const flowPositionXZ = positionWorldXZ.sub(this.uTravelOffsetXZ);
      const gustUv = flowPositionXZ.div(this.uGustTileSizeInMeters);
      const gustNoise = texture(assets.resources.noise, gustUv).level(
        float(3),
      ).g;
      return smoothstep(0.25, 0.75, gustNoise);
    },
  );

  readonly sample = Fn<[positionWorldXZ: Node<"vec2">], Node<"vec2">>(
    ([positionWorldXZ]) => {
      const flowPositionXZ = positionWorldXZ.sub(this.uTravelOffsetXZ);
      const turbulenceUv = flowPositionXZ
        .div(this.uTurbulenceTileSizeInMeters)
        .add(vec2(0.37, 0.61));
      const turbulenceNoise = texture(
        assets.resources.noise,
        turbulenceUv,
      ).level(float(4)).g;

      const gustShape = this.sampleGust(positionWorldXZ);
      const signedGustNoise = gustShape.mul(2).sub(1);
      const signedTurbulenceNoise = turbulenceNoise
        .sub(0.5)
        .mul(3)
        .clamp(-1, 1);

      const gustFactor = signedGustNoise.mul(this.uGustStrength).add(1);
      const turbulenceFactor = signedTurbulenceNoise.mul(
        this.uTurbulenceStrength,
      );

      const perpendicularVelocityXZ = vec2(
        this.uBaseVelocityXZ.y.negate(),
        this.uBaseVelocityXZ.x,
      );

      const gustVelocityXZ = this.uBaseVelocityXZ.mul(gustFactor);
      const turbulenceVelocityXZ =
        perpendicularVelocityXZ.mul(turbulenceFactor);

      return gustVelocityXZ.add(turbulenceVelocityXZ);
    },
  );

  private debug = () => {
    const folder = debugPanel.world.addFolder({
      title: "Wind field",
      expanded: false,
    });
    new WindFlowField(folder);
    folder.addBinding(this.uGustTileSizeInMeters, "value", {
      label: "Gust tile (m)",
      min: 16,
      max: 512,
      step: 1,
    });
    folder.addBinding(this.uTurbulenceTileSizeInMeters, "value", {
      label: "Turbulence tile (m)",
      min: 4,
      max: 128,
      step: 1,
    });
    folder.addBinding(this.uGustStrength, "value", {
      label: "Gust strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(this.uTurbulenceStrength, "value", {
      label: "Turbulence strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
  };
}

class WindFlowField {
  private readonly mesh = new Mesh(
    new WindFlowFieldGeometry(),
    new WindFlowFieldMaterial(),
  );

  constructor(folder: DebugFolder) {
    this.mesh.name = "wind-field-debug";
    this.mesh.frustumCulled = false;

    folder.addBinding(this, "isVisible", { label: "Show field" });
  }

  get isVisible() {
    return this.mesh.parent === stage.mainScene;
  }

  set isVisible(isVisible: boolean) {
    if (isVisible) stage.mainScene.add(this.mesh);
    else stage.mainScene.remove(this.mesh);
  }
}

class WindFlowFieldGeometry extends InstancedBufferGeometry {
  constructor() {
    super();
    this.setAttribute(
      "position",
      new Float32BufferAttribute([-0.2, 0, 0, 0.2, 0, 0, 0, 0, 1], 3),
    );
    this.instanceCount = DEBUG_GRID_SIZE ** 2;
  }
}

class WindFlowFieldMaterial extends MeshBasicNodeMaterial {
  constructor() {
    super({
      color: new Color(0.35, 0.9, 0.6).convertSRGBToLinear(),
      side: DoubleSide,
    });

    this.positionNode = this.getVertexPosition();
  }

  private getVertexPosition = Fn(() => {
    const column = float(instanceIndex.mod(DEBUG_GRID_SIZE));
    const row = float(instanceIndex).div(DEBUG_GRID_SIZE).floor();
    const positionWorldXZ = vec2(column, row)
      .add(0.5)
      .mul(DEBUG_GRID_SPACING_IN_METERS)
      .sub(realmConfig.HALF_MAP_SIZE)
      .toVar();

    const velocityXZ = wind.sample(positionWorldXZ).toVar();
    const speedInMetersPerSecond = velocityXZ.length();
    const forwardDirectionXZ = velocityXZ.div(speedInMetersPerSecond.max(1e-5));
    const lateralDirectionXZ = vec2(
      forwardDirectionXZ.y.negate(),
      forwardDirectionXZ.x,
    );

    const arrowLengthInMeters = speedInMetersPerSecond
      .mul(DEBUG_ARROW_LENGTH_SCALE)
      .min(DEBUG_GRID_SPACING_IN_METERS);
    const forwardOffsetInMeters = positionGeometry.z.mul(arrowLengthInMeters);
    const lateralOffsetInMeters = positionGeometry.x.mul(arrowLengthInMeters);
    const arrowWorldXZ = positionWorldXZ
      .add(forwardDirectionXZ.mul(forwardOffsetInMeters))
      .add(lateralDirectionXZ.mul(lateralOffsetInMeters));

    const heightfield = texture(assets.resources.heightfield.texture);
    const surfaceHeightInMeters = sampleTerrainHeight(
      positionWorldXZ,
      heightfield,
    ).max(0);
    const worldHeightInMeters = surfaceHeightInMeters.add(
      DEBUG_ARROW_HEIGHT_IN_METERS,
    );

    return vec3(arrowWorldXZ.x, worldHeightInMeters, arrowWorldXZ.y);
  });
}

export const wind = new Wind();
