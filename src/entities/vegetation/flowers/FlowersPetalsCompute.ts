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
  step,
  texture,
  uint,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets, environment } from "../../../systems";
import { computeWindFieldUv, computeWindVelocity } from "../../../shaders/wind";
import { petalConfig, petalUniforms } from "./flowersPetalsConfig";

const {
  COUNT,
  MIN_LIFE_SECONDS,
  MAX_LIFE_SECONDS,
  MIN_SWAY_FREQUENCY,
  MAX_SWAY_FREQUENCY,
  SHED_HEIGHT,
  SHED_RADIUS,
  MAX_PLAYER_HEIGHT,
  KICK_SPEED_LIMIT,
  CARRIED_PER_KICK_SPEED,
  PUSH_ASIDE_PER_KICK_SPEED,
  LIFT_PER_KICK_SPEED,
  GUST_LIFT,
  GUST_SCATTER,
  CALM_SHED_RATE,
  FALL_SPEED,
  SWAY,
  AIR_DRAG,
  WORKGROUP_SIZE,
} = petalConfig;

type ShedSource = {
  flowerIndex: Node<"uint">;
  playerOffset: Node<"vec3">;
  playerPosition: Node<"vec3">;
  terrainHeight: Node<"float">;
  grassScale: Node<"float">;
  species: Node<"float">;
  windVelocity: Node<"vec2">;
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
  readonly computeInit;
  readonly computeUpdate;

  constructor() {
    this.data1.value.name = "flowersPetals.petals";
    this.data2.value.name = "flowersPetals.motions";
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = Fn(this.initPetals)().compute(COUNT, workgroup);
    this.computeUpdate = Fn(this.updatePetals)().compute(COUNT, workgroup);
  }

  shedFromFlower = (source: ShedSource) => {
    const { flowerIndex, playerOffset, playerPosition, terrainHeight } = source;
    const shedIndex = flowerIndex.add(petalUniforms.uShedSeed);

    const playerDistanceSquared = playerOffset.xz.dot(playerOffset.xz);
    const playerHeight = playerPosition.y.sub(terrainHeight);
    const isTouched = step(
      playerDistanceSquared,
      SHED_RADIUS * SHED_RADIUS,
    ).mul(step(playerHeight, MAX_PLAYER_HEIGHT));
    const playerVelocity = petalUniforms.uPlayerVelocity;
    const playerSpeed = playerVelocity.xz.length().max(0.001);
    const kickSpeedDecay = playerSpeed.div(KICK_SPEED_LIMIT).negate().exp();
    const kickSpeed = float(1).sub(kickSpeedDecay).mul(KICK_SPEED_LIMIT);
    const kickShare = kickSpeed.div(playerSpeed);
    const crossingShare = petalUniforms.uPlayerStepDistance.div(
      SHED_RADIUS * 2,
    );
    const touchChance = isTouched
      .mul(crossingShare)
      .mul(kickShare)
      .mul(petalUniforms.uPetalsPerFlower);

    const windSpeed = source.windVelocity.length();
    const excessWindSpeed = windSpeed.sub(petalUniforms.uShedWindSpeed).max(0);
    const windShedRate = excessWindSpeed
      .mul(excessWindSpeed)
      .mul(petalUniforms.uWindShedRate)
      .add(CALM_SHED_RATE);
    const windChance = windShedRate.mul(petalUniforms.uDelta);

    const shedRoll = getPetalSeed(shedIndex, SEED_STREAMS.shedRoll);

    If(shedRoll.lessThan(touchChance.add(windChance)), () => {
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
        GUST_SCATTER,
      );
      const gustLift = liftVariation.mul(GUST_LIFT);
      const gustKick = vec3(gustScatter.x, gustLift, gustScatter.y);
      const kick = mix(gustKick, touchKick, isTouched);

      const shedHeight = terrainHeight.add(source.grassScale.mul(SHED_HEIGHT));
      const position = vec3(
        playerOffset.x.add(playerPosition.x),
        shedHeight,
        playerOffset.z.add(playerPosition.z),
      );
      this.data1.element(slot).assign(vec4(position, 0));
      this.data2.element(slot).assign(vec4(kick, source.species));
    });
  };

  private initPetals = () => {
    this.data1
      .element(instanceIndex)
      .assign(vec4(0, -100, 0, MAX_LIFE_SECONDS));
    this.data2.element(instanceIndex).assign(vec4(0));
  };

  private updatePetals = () => {
    const petal = this.data1.element(instanceIndex);
    const motion = this.data2.element(instanceIndex);
    const delta = petalUniforms.uDelta;
    const age = petal.w;

    const isFlying = age.lessThan(getLifetime(instanceIndex));

    If(isFlying, () => {
      const windFieldUv = computeWindFieldUv(
        petal.xz,
        environment.uWindTravel,
        environment.uWindFieldSize,
      );
      const windSample = texture(assets.resources.noiseAtlas, windFieldUv);
      const windVelocity = computeWindVelocity(
        windSample,
        environment.uWindVelocity,
        environment.uWindVariation,
      );
      const windCatchSeed = getPetalSeed(instanceIndex, SEED_STREAMS.windCatch);
      const windCatch = mix(0.7, 1.3, windCatchSeed).mul(
        petalUniforms.uWindCatch,
      );
      const carriedVelocity = windVelocity.mul(windCatch);
      const fallSeed = getPetalSeed(instanceIndex, SEED_STREAMS.fall);
      const fallSpeed = mix(0.6, 1.4, fallSeed).mul(FALL_SPEED);

      const swayAngle = getPetalSeed(instanceIndex, SEED_STREAMS.swayAngle).mul(
        TWO_PI,
      );
      const swayDirection = vec3(swayAngle.cos(), 0, swayAngle.sin());
      const swayFrequency = mix(
        MIN_SWAY_FREQUENCY,
        MAX_SWAY_FREQUENCY,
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
      const swayAmount = mix(0.3, 1.5, swayAmountSeed).mul(SWAY);
      const sway = swayDirection.mul(cos(swayPhase).mul(swayAmount));

      const targetVelocity = vec3(
        carriedVelocity.x,
        fallSpeed.negate(),
        carriedVelocity.y,
      ).add(sway);
      const airDragDecay = delta.mul(-AIR_DRAG).exp();
      const airBlend = float(1).sub(airDragDecay);
      const velocity = mix(motion.xyz, targetVelocity, airBlend);
      const position = petal.xyz.add(velocity.mul(delta));
      petal.assign(vec4(position, age.add(delta)));
      motion.assign(vec4(velocity, motion.w));
    });
  };
}

type SeedStream = (typeof SEED_STREAMS)[keyof typeof SEED_STREAMS];

export const getPetalSeed = (index: Node<"uint">, stream: SeedStream) =>
  hash(index.add(stream * COUNT));

export const getLifetime = Fn<[index: Node<"uint">], Node<"float">>(([index]) =>
  mix(
    MIN_LIFE_SECONDS,
    MAX_LIFE_SECONDS,
    getPetalSeed(index, SEED_STREAMS.lifetime),
  ),
);
