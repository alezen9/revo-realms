import { Color, Vector3 } from "three";
import {
  atomicAdd,
  cos,
  float,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  mix,
  Return,
  step,
  TWO_PI,
  uint,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, StorageBufferNode } from "three/webgpu";
import {
  COUNT as FLAG_COUNT,
  POINTS_X,
  SEGMENTS_X,
  uniforms as flagUniforms,
} from "./Expedition33FlagCompute";
import { weatherSystem } from "../../weather/WeatherSystem";
import { uGameDeltaTimeInSeconds } from "../../../engine/time/gameTime";

export const COUNT = 256;
export const MAX_LIFE_SECONDS = 9;
const MIN_LIFE_SECONDS = 6;
const WORKGROUP_SIZE = 64;
const MIN_SHED_WIDTH_RATIO = 0.55;
const MIN_SWAY_RATE_IN_RADIANS_PER_SECOND = 1.2;
const MAX_SWAY_RATE_IN_RADIANS_PER_SECOND = 2.2;

export const SEED_STREAMS = {
  shedRoll: 0,
  fall: 2,
  lifetime: 3,
  size: 5,
  white: 6,
  swayFrequency: 8,
  swayPhase: 9,
  swayAngle: 10,
  swayAmount: 11,
  windCatch: 12,
  tiltX: 13,
  tiltY: 14,
  tiltZ: 15,
  spinX: 16,
  spinY: 17,
  spinZ: 18,
} as const;

type SeedStream = (typeof SEED_STREAMS)[keyof typeof SEED_STREAMS];

export const petalUniforms = {
  uCanShed: uniform(false),
  uFlagOrigin: uniform(new Vector3()),
  uShedSeed: uniform(0, "uint"),
  uCalmShedRate: uniform(0.008),
  uWindShedRate: uniform(0.08),
  uWindSpeed: uniform(2.5),
  uFallSpeed: uniform(0.3),
  uSway: uniform(0.5),
  uSpin: uniform(1.6),
  uAirDrag: uniform(1.5),
  uSize: uniform(0.21),
  uBordeaux: uniform(new Color(0x6a0d1d)),
  uWhite: uniform(new Color(1, 1, 1)),
  uWhiteShare: uniform(1 / 6),
};

export class Expedition33PetalsCompute {
  readonly name = "Expedition33 petals";
  isActive = true;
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
  // w -> unused
  private readonly data2 = instancedArray(COUNT, "vec4");
  // 0 -> shed petal count
  private readonly data3 = instancedArray(1, "uint").toAtomic();
  private readonly flagPositions: StorageBufferNode<"vec4">;

  constructor(flagPositions: StorageBufferNode<"vec4">) {
    this.flagPositions = flagPositions;
    this.data1.value.name = "flagPetals.petals";
    this.data2.value.name = "flagPetals.motions";
    const workgroup = [WORKGROUP_SIZE];
    this.initNodes = [this.initPetals().compute(COUNT, workgroup)];
    this.updateNodes = [
      this.shedPetals().compute(FLAG_COUNT, workgroup),
      this.updatePetals().compute(COUNT, workgroup),
    ];
  }

  private initPetals = Fn(() => {
    const hiddenPetal = vec4(0, -100, 0, MAX_LIFE_SECONDS);
    this.data1.element(instanceIndex).assign(hiddenPetal);
    this.data2.element(instanceIndex).assign(vec4(0));
  });

  private shedPetals = Fn(() => {
    If(petalUniforms.uCanShed.not(), () => {
      Return();
    });

    const column = float(instanceIndex).mod(POINTS_X);
    const isShedBand = step(MIN_SHED_WIDTH_RATIO, column.div(SEGMENTS_X));
    const shedRate = weatherSystem.uStrongWindFactor
      .mul(petalUniforms.uWindShedRate)
      .add(petalUniforms.uCalmShedRate);
    const shedChance = isShedBand.mul(shedRate).mul(uGameDeltaTimeInSeconds);
    const shedIndex = instanceIndex.add(petalUniforms.uShedSeed);
    const shedRoll = getPetalSeed(shedIndex, SEED_STREAMS.shedRoll);

    If(shedRoll.lessThan(shedChance), () => {
      const shedCount = this.data3.element(0);
      const slot = atomicAdd(shedCount, 1).mod(uint(COUNT));
      const clothPosition = this.flagPositions.element(instanceIndex).xyz;
      const position = petalUniforms.uFlagOrigin.add(clothPosition);
      this.data1.element(slot).assign(vec4(position, 0));
      this.data2.element(slot).assign(vec4(0));
    });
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
      const windCatch = mix(0.7, 1.3, windCatchSeed);
      const windSpeed = flagUniforms.uWindStrength
        .mul(weatherSystem.uLightWindFactor)
        .add(weatherSystem.uStrongWindFactor)
        .mul(petalUniforms.uWindSpeed)
        .mul(windCatch);
      const fallSeed = getPetalSeed(instanceIndex, SEED_STREAMS.fall);
      const fallSpeed = petalUniforms.uFallSpeed.mul(mix(0.6, 1.4, fallSeed));

      const swayAngleSeed = getPetalSeed(instanceIndex, SEED_STREAMS.swayAngle);
      const swayAngle = swayAngleSeed.mul(TWO_PI);
      const swayDirection = vec3(swayAngle.cos(), 0, swayAngle.sin());
      const swayPhase = getSwayPhase(instanceIndex, age);
      const swayAmountSeed = getPetalSeed(
        instanceIndex,
        SEED_STREAMS.swayAmount,
      );
      const swayAmount = petalUniforms.uSway.mul(mix(0.3, 1.5, swayAmountSeed));
      const sway = swayDirection.mul(cos(swayPhase).mul(swayAmount));

      const fall = vec3(0, fallSpeed.negate(), 0);
      const targetVelocity = windDirection.mul(windSpeed).add(sway).add(fall);
      const airDragDecay = petalUniforms.uAirDrag.mul(delta).negate().exp();
      const airBlend = float(1).sub(airDragDecay);
      const velocity = mix(motion.xyz, targetVelocity, airBlend);
      const position = petal.xyz.add(velocity.mul(delta));
      petal.assign(vec4(position, age.add(delta)));
      motion.assign(vec4(velocity, motion.w));
    });
  });
}

export const getPetalSeed = Fn<
  [index: Node<"uint">, stream: SeedStream],
  Node<"float">
>(([index, stream]) => hash(index.add(uint(stream).mul(COUNT))));

export const getLifetime = Fn<[index: Node<"uint">], Node<"float">>(
  ([index]) => {
    const lifetimeSeed = getPetalSeed(index, SEED_STREAMS.lifetime);
    return mix(MIN_LIFE_SECONDS, MAX_LIFE_SECONDS, lifetimeSeed);
  },
);

const getSwayPhase = Fn<
  [index: Node<"uint">, age: Node<"float">],
  Node<"float">
>(([index, age]) => {
  const frequencySeed = getPetalSeed(index, SEED_STREAMS.swayFrequency);
  const frequency = mix(
    MIN_SWAY_RATE_IN_RADIANS_PER_SECOND,
    MAX_SWAY_RATE_IN_RADIANS_PER_SECOND,
    frequencySeed,
  );
  const offset = getPetalSeed(index, SEED_STREAMS.swayPhase).mul(TWO_PI);
  return age.mul(frequency).add(offset);
});
