import {
  Fn,
  If,
  Loop,
  exp,
  instanceIndex,
  invocationLocalIndex,
  mix,
  step,
  storageBarrier,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { wind } from "../../../../systems";
import { config, uniforms } from "./expedition33FlagConfig";
import {
  createParticleBuffer,
  getGridCoordinates,
  type ParticleBuffer,
} from "./data";
import { getStaffAnchor, solveConstraintsJacobi } from "./constraints";
import { getWindAcceleration } from "./wind";

const {
  STEP_SECONDS,
  COUNT,
  MAX_SPEED,
  PARTICLES_PER_INVOCATION,
  WORKGROUP_SIZE,
} = config;
const EPSILON = 1e-5;

const integrateVerlet = Fn<
  [
    positions: ParticleBuffer,
    previousPositions: ParticleBuffer,
    predictedPositions: ParticleBuffer,
    index: Node<"uint">,
  ],
  void
>(([positions, previousPositions, predictedPositions, index]) => {
  const coordinates = getGridCoordinates(index);
  const position = positions.element(index).xyz.toVar();
  const previous = previousPositions.element(index).xyz;

  const damping = exp(uniforms.uDamping.mul(-STEP_SECONDS));
  const displacement = position.sub(previous).mul(damping).toVar();
  const displacementLength = displacement.length().max(EPSILON);
  const maxDisplacement = displacementLength.min(MAX_SPEED * STEP_SECONDS);
  displacement.mulAssign(maxDisplacement.div(displacementLength));

  const gravity = vec3(0, uniforms.uGravity.negate(), 0);
  const windAcceleration = getWindAcceleration(
    positions,
    index,
    coordinates,
    displacement.div(STEP_SECONDS),
  );
  const acceleration = gravity.add(windAcceleration);
  const predicted = position
    .add(displacement)
    .add(acceleration.mul(STEP_SECONDS * STEP_SECONDS));

  const isPinned = step(coordinates.x, 0.5);
  const anchor = getStaffAnchor(coordinates.w);
  previousPositions
    .element(index)
    .assign(vec4(mix(position, anchor, isPinned), 0));
  predictedPositions
    .element(index)
    .assign(vec4(mix(predicted, anchor, isPinned), 0));
}, "void");

const OWNED_SLOTS = {
  start: 0,
  end: PARTICLES_PER_INVOCATION,
  type: "uint",
} as const;

const getOwnedParticleIndex = Fn<[slot: Node<"uint">], Node<"uint">>(([slot]) =>
  invocationLocalIndex.add(slot.mul(WORKGROUP_SIZE)),
);

const initParticles = Fn<
  [positions: ParticleBuffer, previousPositions: ParticleBuffer],
  void
>(([positions, previousPositions]) => {
  const coordinates = getGridCoordinates(instanceIndex);
  const windDirection = vec3(wind.uDirection.x, 0, wind.uDirection.y);
  const distanceFromStaff = coordinates.z.mul(uniforms.uFlagWidth);
  const restPosition = getStaffAnchor(coordinates.w).add(
    windDirection.mul(distanceFromStaff),
  );
  positions.element(instanceIndex).assign(vec4(restPosition, 0));
  previousPositions.element(instanceIndex).assign(vec4(restPosition, 0));
});

const simulateSteps = Fn<
  [
    positions: ParticleBuffer,
    previousPositions: ParticleBuffer,
    predictedPositions: ParticleBuffer,
  ],
  void
>(([positions, previousPositions, predictedPositions]) => {
  Loop({ start: 0, end: uniforms.uStepCount, type: "uint" }, () => {
    Loop(OWNED_SLOTS, ({ i: slot }) => {
      const index = getOwnedParticleIndex(slot);
      If(index.lessThan(COUNT), () => {
        integrateVerlet(
          positions,
          previousPositions,
          predictedPositions,
          index,
        );
      });
    });
    storageBarrier();

    Loop(OWNED_SLOTS, ({ i: slot }) => {
      const index = getOwnedParticleIndex(slot);
      If(index.lessThan(COUNT), () => {
        solveConstraintsJacobi(predictedPositions, positions, index);
      });
    });
    storageBarrier();
  });
});

export class Expedition33FlagCompute {
  readonly positions = createParticleBuffer();
  readonly previousPositions = createParticleBuffer();
  private predictedPositions = createParticleBuffer();
  readonly computeInit = initParticles(
    this.positions,
    this.previousPositions,
  ).compute(COUNT, [WORKGROUP_SIZE]);
  readonly computeUpdate = simulateSteps(
    this.positions,
    this.previousPositions,
    this.predictedPositions,
  ).compute(WORKGROUP_SIZE, [WORKGROUP_SIZE]);
}
