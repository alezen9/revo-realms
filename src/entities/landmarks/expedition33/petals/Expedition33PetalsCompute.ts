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
  uint,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, StorageArrayElementNode } from "three/webgpu";
import { wind } from "../../../../systems";
import { config, uniforms } from "../flag/expedition33FlagConfig";
import { petalConfig, petalUniforms } from "./expedition33PetalsConfig";
import { type Expedition33FlagCompute } from "../flag/Expedition33FlagCompute";
import type { ParticleBuffer } from "../flag/data";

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

const createPetalBuffer = () => instancedArray(COUNT, "vec4");
const createShedCounter = () => instancedArray(1, "uint").toAtomic();
export type PetalBuffer = ReturnType<typeof createPetalBuffer>;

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

const initPetals = Fn<[petals: PetalBuffer, motions: PetalBuffer], void>(
  ([petals, motions]) => {
    petals.element(instanceIndex).assign(vec4(0, -100, 0, MAX_LIFE_SECONDS));
    motions.element(instanceIndex).assign(vec4(0));
  },
);

const shedPetals = Fn<
  [
    petals: PetalBuffer,
    motions: PetalBuffer,
    shedCount: StorageArrayElementNode<"uint">,
    clothPositions: ParticleBuffer,
  ],
  void
>(([petals, motions, shedCount, clothPositions]) => {
  If(petalUniforms.uCanShed.not(), () => {
    Return();
  });

  const column = float(instanceIndex).mod(POINTS_X);
  const isShedBand = step(MIN_SHED_WIDTH_RATIO, column.div(SEGMENTS_X));
  const shedRate = wind.uIntensityDirectional
    .mul(petalUniforms.uWindShedRate)
    .add(petalUniforms.uCalmShedRate);
  const shedChance = isShedBand.mul(shedRate).mul(petalUniforms.uDelta);
  const shedIndex = instanceIndex.add(petalUniforms.uShedSeed);
  const shedRoll = getPetalSeed(shedIndex, SEED_STREAMS.shedRoll);

  If(shedRoll.lessThan(shedChance), () => {
    const slot = atomicAdd(shedCount, 1).mod(uint(COUNT));
    const clothPosition = clothPositions.element(instanceIndex).xyz;
    const position = petalUniforms.uFlagOrigin.add(clothPosition);
    petals.element(slot).assign(vec4(position, 0));
    motions.element(slot).assign(vec4(0));
  });
});

const updatePetals = Fn<[petals: PetalBuffer, motions: PetalBuffer], void>(
  ([petals, motions]) => {
    const petal = petals.element(instanceIndex);
    const motion = motions.element(instanceIndex);
    const delta = petalUniforms.uDelta;
    const age = petal.w;

    const isFlying = age.lessThan(getLifetime(instanceIndex));

    If(isFlying, () => {
      const windDirection = vec3(wind.uDirection.x, 0, wind.uDirection.y);
      const windCatchSeed = getPetalSeed(instanceIndex, SEED_STREAMS.windCatch);
      const windSpeed = uniforms.uWindStrength
        .add(wind.uIntensityDirectional)
        .mul(petalUniforms.uWindSpeed)
        .mul(mix(0.7, 1.3, windCatchSeed));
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

      const targetVelocity = windDirection
        .mul(windSpeed)
        .add(sway)
        .add(vec3(0, fallSpeed.negate(), 0));
      const airDragDecay = petalUniforms.uAirDrag.mul(delta).negate().exp();
      const airBlend = float(1).sub(airDragDecay);
      const velocity = mix(motion.xyz, targetVelocity, airBlend);
      const position = petal.xyz.add(velocity.mul(delta));
      petal.assign(vec4(position, age.add(delta)));
      motion.assign(vec4(velocity, motion.w));
    });
  },
);

export class Expedition33PetalsCompute {
  // xyz -> world position, w -> seconds alive, a full life or more means not flying
  readonly petals = createPetalBuffer();
  readonly motions = createPetalBuffer();
  readonly shedCounter = createShedCounter();
  readonly computeInit;
  readonly computeUpdate;

  constructor(flagCompute: Expedition33FlagCompute) {
    this.petals.value.name = "flagPetals.petals";
    this.motions.value.name = "flagPetals.motions";
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = initPetals(this.petals, this.motions).compute(
      COUNT,
      workgroup,
    );
    const computeShed = shedPetals(
      this.petals,
      this.motions,
      this.shedCounter.element(0),
      flagCompute.positions,
    ).compute(CLOTH_COUNT, workgroup);
    const computeFly = updatePetals(this.petals, this.motions).compute(
      COUNT,
      workgroup,
    );
    this.computeUpdate = [computeShed, computeFly];
  }
}
