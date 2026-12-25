import {
  Fn,
  If,
  TWO_PI,
  atomicAdd,
  cos,
  float,
  hash,
  instanceIndex,
  instancedArray,
  mix,
  sin,
  smoothstep,
  step,
  uint,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { type Node, Vector3 } from "three/webgpu";

import {
  uGameDeltaTimeInSeconds,
  uGameTimeInSeconds,
} from "../../../engine/time/gameTime";
import { player } from "../../player/Player";
import { weatherSystem } from "../../weather/WeatherSystem";

export const COUNT = 4096;
const WORKGROUP_SIZE = 64;
const MIN_LIFE_SECONDS = 2.5;
const MAX_LIFE_SECONDS = 4;
export const GROW_END_LIFE_SHARE = 0.08;
export const SHRINK_START_LIFE_SHARE = 0.6;
const MIN_SWAY_RATE_IN_RADIANS_PER_SECOND = 1.2;
const MAX_SWAY_RATE_IN_RADIANS_PER_SECOND = 2.2;
const SHED_HEIGHT_PER_GRASS_SCALE = 0.6;
const SHED_RADIUS_IN_METERS = 1.2;
const KICK_SPEED_LIMIT_IN_METERS_PER_SECOND = 12;
const CARRIED_PER_KICK_SPEED = 0.5;
const PUSH_ASIDE_PER_KICK_SPEED = 0.3;
const LIFT_PER_KICK_SPEED = 0.12;
const GUST_LIFT_IN_METERS_PER_SECOND = 0.8;
const GUST_SCATTER_IN_METERS_PER_SECOND = 1;
const CALM_SHEDS_PER_SECOND = 0.002;
const CALM_WIND_SHARE = 0.3;
const WIND_SPEED_IN_METERS_PER_SECOND = 2.5;
const FALL_SPEED_IN_METERS_PER_SECOND = 1.8;
const SWAY_SPEED_IN_METERS_PER_SECOND = 0.5;
export const MAX_SPIN_IN_RADIANS_PER_SECOND = 3;
const AIR_DRAG_PER_SECOND = 1.6;
export const GLINT_SHARPNESS = 6;
const MAX_PLAYER_HEIGHT_IN_METERS = 0.9;
export const MAX_STEP_DISTANCE_IN_METERS = 5;
const GUST_WAVE_IN_RADIANS_PER_METER = 0.16;
const GUST_WAVE_SPEED_IN_RADIANS_PER_SECOND = 2;

export const petalUniforms = {
  uPlayerVelocity: uniform(new Vector3()),
  uPlayerStepDistance: uniform(0),
  uShedSeed: uniform(0, "uint"),
  uPetalsPerFlower: uniform(5),
  uGustShedRate: uniform(0.5),
  uSize: uniform(0.27),
  uGlint: uniform(5),
};

type ShedSource = {
  flowerIndex: Node<"uint">;
  playerOffset: Node<"vec3">;
  terrainHeight: Node<"float">;
  grassScale: Node<"float">;
  species: Node<"float">;
};

export const SEED_STREAMS = {
  shedRoll: 0,
  shedAngle: 1,
  inherit: 5,
  lift: 6,
  fall: 7,
  lifetime: 8,
  size: 9,
  shade: 10,
  swayFrequency: 11,
  swayPhase: 12,
  swayAngle: 13,
  swayAmount: 14,
  windCatch: 15,
  tiltX: 16,
  tiltY: 17,
  tiltZ: 18,
  spinX: 19,
  spinY: 20,
  spinZ: 21,
} as const;

export class FlowersPetalsCompute {
  readonly name = "Flowers petals";
  readonly isActive = true;
  readonly initNodes;
  readonly updateNodes;
  // x -> world position x
  // y -> world position y
  // z -> world position z
  // w -> age in seconds
  readonly data1 = instancedArray(COUNT, "vec4");
  // x -> velocity x
  // y -> velocity y
  // z -> velocity z
  // w -> species
  readonly data2 = instancedArray(COUNT, "vec4");
  // shed petal count
  private readonly data3 = instancedArray(1, "uint").toAtomic();

  constructor() {
    this.data1.value.name = "flowersPetals.petals";
    this.data2.value.name = "flowersPetals.motions";
    const workgroup = [WORKGROUP_SIZE];
    this.initNodes = [this.initPetals().compute(COUNT, workgroup)];
    this.updateNodes = [this.updatePetals().compute(COUNT, workgroup)];
  }

  shedFromFlower = Fn<ShedSource, void>((source) => {
    const { flowerIndex, playerOffset, terrainHeight } = source;
    const shedIndex = flowerIndex.add(petalUniforms.uShedSeed);

    const playerDistanceSquared = playerOffset.xz.dot(playerOffset.xz);
    const playerHeight = player.uPosition.y.sub(terrainHeight);
    const isTouched = step(
      playerDistanceSquared,
      SHED_RADIUS_IN_METERS * SHED_RADIUS_IN_METERS,
    ).mul(step(playerHeight, MAX_PLAYER_HEIGHT_IN_METERS));
    const playerVelocity = petalUniforms.uPlayerVelocity;
    const playerSpeed = playerVelocity.xz.length().max(0.001);
    const kickSpeedDecay = playerSpeed
      .div(KICK_SPEED_LIMIT_IN_METERS_PER_SECOND)
      .negate()
      .exp();
    const kickSpeed = float(1)
      .sub(kickSpeedDecay)
      .mul(KICK_SPEED_LIMIT_IN_METERS_PER_SECOND);
    const kickShare = kickSpeed.div(playerSpeed);
    const crossingShare = petalUniforms.uPlayerStepDistance.div(
      SHED_RADIUS_IN_METERS * 2,
    );
    const touchChance = isTouched
      .mul(crossingShare)
      .mul(kickShare)
      .mul(petalUniforms.uPetalsPerFlower);

    const downwind = playerOffset.xz.dot(weatherSystem.uWindDirectionXZ);
    const gustPhase = downwind
      .mul(GUST_WAVE_IN_RADIANS_PER_METER)
      .sub(uGameTimeInSeconds.mul(GUST_WAVE_SPEED_IN_RADIANS_PER_SECOND));
    const gustWave = smoothstep(0.3, 0.9, sin(gustPhase).mul(0.5).add(0.5));
    const gustRate = weatherSystem.uStrongWindFactor
      .mul(petalUniforms.uGustShedRate)
      .add(CALM_SHEDS_PER_SECOND);
    const gustChance = gustWave.mul(gustRate).mul(uGameDeltaTimeInSeconds);

    const shedRoll = getPetalSeed(shedIndex, SEED_STREAMS.shedRoll);

    If(shedRoll.lessThan(touchChance.add(gustChance)), () => {
      const shedCount = this.data3.element(0);
      const slot = atomicAdd(shedCount, 1).mod(uint(COUNT));
      const awayFromPlayer = playerOffset.xz.div(
        playerDistanceSquared.sqrt().max(0.001),
      );
      const inheritSeed = getPetalSeed(shedIndex, SEED_STREAMS.inherit);
      const liftSeed = getPetalSeed(shedIndex, SEED_STREAMS.lift);
      const liftVariation = mix(0.4, 1.4, liftSeed);

      const carried = playerVelocity
        .mul(kickShare)
        .mul(mix(0.4, 1.4, inheritSeed))
        .mul(CARRIED_PER_KICK_SPEED);
      const pushedAside = awayFromPlayer.mul(
        kickSpeed.mul(PUSH_ASIDE_PER_KICK_SPEED),
      );
      const thrownUp = kickSpeed.mul(LIFT_PER_KICK_SPEED).mul(liftVariation);
      const touchKick = carried.add(
        vec3(pushedAside.x, thrownUp, pushedAside.y),
      );

      const shedAngle = getPetalSeed(shedIndex, SEED_STREAMS.shedAngle).mul(
        TWO_PI,
      );
      const gustScatter = vec2(shedAngle.cos(), shedAngle.sin()).mul(
        GUST_SCATTER_IN_METERS_PER_SECOND,
      );
      const gustLift = liftVariation.mul(GUST_LIFT_IN_METERS_PER_SECOND);
      const gustKick = vec3(gustScatter.x, gustLift, gustScatter.y);
      const kick = mix(gustKick, touchKick, isTouched);

      const shedHeight = terrainHeight.add(
        source.grassScale.mul(SHED_HEIGHT_PER_GRASS_SCALE),
      );
      const position = vec3(
        playerOffset.x.add(player.uPosition.x),
        shedHeight,
        playerOffset.z.add(player.uPosition.z),
      );
      this.data1.element(slot).assign(vec4(position, 0));
      this.data2.element(slot).assign(vec4(kick, source.species));
    });
  }, "void");

  private initPetals = Fn(() => {
    this.data1
      .element(instanceIndex)
      .assign(vec4(0, -100, 0, MAX_LIFE_SECONDS));
    this.data2.element(instanceIndex).assign(vec4(0));
  });

  private updatePetals = Fn(() => {
    const petal = this.data1.element(instanceIndex);
    const motion = this.data2.element(instanceIndex);
    const delta = uGameDeltaTimeInSeconds;
    const age = petal.w;

    const isFlying = age.lessThan(getLifetime(instanceIndex));

    If(isFlying, () => {
      const windDirection = vec3(
        weatherSystem.uWindDirectionXZ.x,
        0,
        weatherSystem.uWindDirectionXZ.y,
      );
      const windCatchSeed = getPetalSeed(instanceIndex, SEED_STREAMS.windCatch);
      const windSpeed = weatherSystem.uStrongWindFactor
        .add(weatherSystem.uLightWindFactor.mul(CALM_WIND_SHARE))
        .mul(WIND_SPEED_IN_METERS_PER_SECOND)
        .mul(mix(0.7, 1.3, windCatchSeed));
      const fallSeed = getPetalSeed(instanceIndex, SEED_STREAMS.fall);
      const fallSpeed = mix(0.6, 1.4, fallSeed).mul(
        FALL_SPEED_IN_METERS_PER_SECOND,
      );

      const swayAngle = getPetalSeed(instanceIndex, SEED_STREAMS.swayAngle).mul(
        TWO_PI,
      );
      const swayDirection = vec3(swayAngle.cos(), 0, swayAngle.sin());
      const swayFrequency = mix(
        MIN_SWAY_RATE_IN_RADIANS_PER_SECOND,
        MAX_SWAY_RATE_IN_RADIANS_PER_SECOND,
        getPetalSeed(instanceIndex, SEED_STREAMS.swayFrequency),
      );
      const swayOffset = getPetalSeed(
        instanceIndex,
        SEED_STREAMS.swayPhase,
      ).mul(TWO_PI);
      const swayPhase = age.mul(swayFrequency).add(swayOffset);
      const swayAmountSeed = getPetalSeed(
        instanceIndex,
        SEED_STREAMS.swayAmount,
      );
      const swayAmount = mix(0.3, 1.5, swayAmountSeed).mul(
        SWAY_SPEED_IN_METERS_PER_SECOND,
      );
      const sway = swayDirection.mul(cos(swayPhase).mul(swayAmount));

      const targetVelocity = windDirection
        .mul(windSpeed)
        .add(sway)
        .add(vec3(0, fallSpeed.negate(), 0));
      const airDragDecay = delta.mul(-AIR_DRAG_PER_SECOND).exp();
      const airBlend = float(1).sub(airDragDecay);
      const velocity = mix(motion.xyz, targetVelocity, airBlend);
      const position = petal.xyz.add(velocity.mul(delta));
      petal.assign(vec4(position, age.add(delta)));
      motion.assign(vec4(velocity, motion.w));
    });
  });
}

type SeedStream = (typeof SEED_STREAMS)[keyof typeof SEED_STREAMS];

export const getPetalSeed = Fn<
  [index: Node<"uint">, stream: SeedStream],
  Node<"float">
>(([index, stream]) => hash(index.add(uint(stream).mul(COUNT))));

export const getLifetime = Fn<[index: Node<"uint">], Node<"float">>(([index]) =>
  mix(
    MIN_LIFE_SECONDS,
    MAX_LIFE_SECONDS,
    getPetalSeed(index, SEED_STREAMS.lifetime),
  ),
);
