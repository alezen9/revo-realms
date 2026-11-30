import {
  Fn,
  If,
  Return,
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
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets, environment } from "../../../../systems";
import {
  computeWindFieldUv,
  computeWindVelocity,
} from "../../../../shaders/wind";
import { config } from "../flag/expedition33FlagConfig";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import { type Expedition33FlagCompute } from "../flag/Expedition33FlagCompute";

const {
  COUNT,
  MIN_LIFE_SECONDS,
  MAX_LIFE_SECONDS,
  MIN_SWAY_FREQUENCY,
  MAX_SWAY_FREQUENCY,
  MIN_SHED_WIDTH_RATIO,
  WORKGROUP_SIZE,
} = petalConfig;
const { SEGMENTS_X, POINTS_X } = config;
const CLOTH_COUNT = config.COUNT;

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

export class Expedition33PetalsCompute {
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
  // shed petal count
  private readonly data3 = instancedArray(1, "uint").toAtomic();
  readonly computeInit;
  readonly computeUpdate;
  private readonly flagCompute: Expedition33FlagCompute;

  constructor(flagCompute: Expedition33FlagCompute) {
    this.flagCompute = flagCompute;
    this.data1.value.name = "flagPetals.petals";
    this.data2.value.name = "flagPetals.motions";
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = Fn(this.initPetals)().compute(COUNT, workgroup);
    const computeShed = Fn(this.shedPetals)().compute(CLOTH_COUNT, workgroup);
    const computeFly = Fn(this.updatePetals)().compute(COUNT, workgroup);
    this.computeUpdate = [computeShed, computeFly];
  }

  private initPetals = () => {
    this.data1
      .element(instanceIndex)
      .assign(vec4(0, -100, 0, MAX_LIFE_SECONDS));
    this.data2.element(instanceIndex).assign(vec4(0));
  };

  private shedPetals = () => {
    If(petalUniforms.uCanShed.not(), () => {
      Return();
    });

    const column = float(instanceIndex).mod(POINTS_X);
    const isShedBand = step(MIN_SHED_WIDTH_RATIO, column.div(SEGMENTS_X));
    const windFieldUv = computeWindFieldUv(
      petalUniforms.uFlagOrigin.xz,
      environment.uWindTravel,
      environment.uWindFieldSize,
    );
    const windSample = texture(assets.resources.noiseAtlas, windFieldUv);
    const windVelocity = computeWindVelocity(
      windSample,
      environment.uWindVelocity,
      environment.uWindVariation,
    );
    const windSpeed = windVelocity.length();
    const excessWindSpeed = windSpeed.sub(petalUniforms.uShedWindSpeed).max(0);
    const shedRate = excessWindSpeed
      .mul(excessWindSpeed)
      .mul(petalUniforms.uWindShedRate)
      .add(petalUniforms.uCalmShedRate);
    const shedChance = isShedBand.mul(shedRate).mul(petalUniforms.uDelta);
    const shedIndex = instanceIndex.add(petalUniforms.uShedSeed);
    const shedRoll = getPetalSeed(shedIndex, SEED_STREAMS.shedRoll);

    If(shedRoll.lessThan(shedChance), () => {
      const shedCount = this.data3.element(0);
      const slot = atomicAdd(shedCount, 1).mod(uint(COUNT));
      const clothPosition = this.flagCompute.data1.element(instanceIndex).xyz;
      const position = petalUniforms.uFlagOrigin.add(clothPosition);
      this.data1.element(slot).assign(vec4(position, 0));
      this.data2.element(slot).assign(vec4(0));
    });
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
      const fallSpeed = petalUniforms.uFallSpeed.mul(mix(0.6, 1.4, fallSeed));

      const swayAngle = getPetalSeed(instanceIndex, SEED_STREAMS.swayAngle).mul(
        TWO_PI,
      );
      const swayDirection = vec3(swayAngle.cos(), 0, swayAngle.sin());
      const swayPhase = getSwayPhase(instanceIndex, age);
      const swayAmountSeed = getPetalSeed(
        instanceIndex,
        SEED_STREAMS.swayAmount,
      );
      const swayAmount = petalUniforms.uSway.mul(mix(0.3, 1.5, swayAmountSeed));
      const sway = swayDirection.mul(cos(swayPhase).mul(swayAmount));

      const targetVelocity = vec3(
        carriedVelocity.x,
        fallSpeed.negate(),
        carriedVelocity.y,
      ).add(sway);
      const airDragDecay = petalUniforms.uAirDrag.mul(delta).negate().exp();
      const airBlend = float(1).sub(airDragDecay);
      const velocity = mix(motion.xyz, targetVelocity, airBlend);
      const position = petal.xyz.add(velocity.mul(delta));
      petal.assign(vec4(position, age.add(delta)));
      motion.assign(vec4(velocity, motion.w));
    });
  };
}

export const getPetalSeed = (index: Node<"uint">, stream: SeedStream) =>
  hash(index.add(stream * COUNT));

export const getLifetime = Fn<[index: Node<"uint">], Node<"float">>(([index]) =>
  mix(
    MIN_LIFE_SECONDS,
    MAX_LIFE_SECONDS,
    getPetalSeed(index, SEED_STREAMS.lifetime),
  ),
);

const getSwayPhase = Fn<
  [index: Node<"uint">, age: Node<"float">],
  Node<"float">
>(([index, age]) => {
  const frequency = mix(
    MIN_SWAY_FREQUENCY,
    MAX_SWAY_FREQUENCY,
    getPetalSeed(index, SEED_STREAMS.swayFrequency),
  );
  const offset = getPetalSeed(index, SEED_STREAMS.swayPhase).mul(TWO_PI);
  return age.mul(frequency).add(offset);
});
