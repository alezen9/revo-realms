import type { Assets } from "../../../../engine/assets/Assets";
import type { Wind } from "../../../Wind";
import {
  Fn,
  texture,
  If,
  Loop,
  exp,
  instanceIndex,
  invocationLocalIndex,
  instancedArray,
  mix,
  step,
  storageBarrier,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";

import { config, uniforms } from "./expedition33FlagConfig";
import { getGridCoordinates } from "./data";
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

const OWNED_SLOTS = {
  start: 0,
  end: PARTICLES_PER_INVOCATION,
  type: "uint",
} as const;

export class Expedition33FlagCompute {
  // x -> position x
  // y -> position y
  // z -> position z
  // w -> unused
  readonly data1 = instancedArray(COUNT, "vec4");
  // x -> previous position x
  // y -> previous position y
  // z -> previous position z
  // w -> unused
  private readonly data2 = instancedArray(COUNT, "vec4");
  // x -> predicted position x
  // y -> predicted position y
  // z -> predicted position z
  // w -> unused
  private readonly data3 = instancedArray(COUNT, "vec4");
  readonly resources = new GpuResources(
    this.data1.value,
    this.data2.value,
    this.data3.value,
  );
  readonly computeInit;
  readonly computeUpdate;

  constructor(
    private readonly assets: Assets,
    private readonly wind: Wind,
  ) {
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = this.initParticles().compute(COUNT, workgroup);
    this.computeUpdate = this.simulateSteps().compute(
      WORKGROUP_SIZE,
      workgroup,
    );
  }

  private initParticles = Fn(() => {
    const coordinates = getGridCoordinates(instanceIndex);
    const windDirection = vec3(
      this.wind.uDirection.x,
      0,
      this.wind.uDirection.y,
    );
    const distanceFromStaff = coordinates.z.mul(uniforms.uFlagWidth);
    const restPosition = getStaffAnchor(coordinates.w).add(
      windDirection.mul(distanceFromStaff),
    );
    this.data1.element(instanceIndex).assign(vec4(restPosition, 0));
    this.data2.element(instanceIndex).assign(vec4(restPosition, 0));
  });

  private simulateSteps = Fn(() => {
    Loop({ start: 0, end: uniforms.uStepCount, type: "uint" }, () => {
      Loop(OWNED_SLOTS, ({ i: slot }) => {
        const index = getOwnedParticleIndex(slot);
        If(index.lessThan(COUNT), () => {
          this.integrateVerlet(index);
        });
      });
      storageBarrier();

      Loop(OWNED_SLOTS, ({ i: slot }) => {
        const index = getOwnedParticleIndex(slot);
        If(index.lessThan(COUNT), () => {
          solveConstraintsJacobi(this.data3, this.data1, index);
        });
      });
      storageBarrier();
    });
  });

  private integrateVerlet = Fn<[index: Node<"uint">], void>(([index]) => {
    const coordinates = getGridCoordinates(index);
    const position = this.data1.element(index).xyz.toVar();
    const previous = this.data2.element(index).xyz;

    const damping = exp(uniforms.uDamping.mul(-STEP_SECONDS));
    const displacement = position.sub(previous).mul(damping).toVar();
    const displacementLength = displacement.length().max(EPSILON);
    const maxDisplacement = displacementLength.min(MAX_SPEED * STEP_SECONDS);
    displacement.mulAssign(maxDisplacement.div(displacementLength));

    const gravity = vec3(0, uniforms.uGravity.negate(), 0);
    const windAcceleration = getWindAcceleration(
      this.data1,
      index,
      coordinates,
      displacement.div(STEP_SECONDS),
      this.wind.uDirection,
      this.wind.uIntensityDirectional,
      texture(this.assets.resources.noiseAtlas),
    );
    const acceleration = gravity.add(windAcceleration);
    const predicted = position
      .add(displacement)
      .add(acceleration.mul(STEP_SECONDS * STEP_SECONDS));

    const isPinned = step(coordinates.x, 0.5);
    const anchor = getStaffAnchor(coordinates.w);
    this.data2.element(index).assign(vec4(mix(position, anchor, isPinned), 0));
    this.data3.element(index).assign(vec4(mix(predicted, anchor, isPinned), 0));
  }, "void");
}

const getOwnedParticleIndex = Fn<[slot: Node<"uint">], Node<"uint">>(([slot]) =>
  invocationLocalIndex.add(slot.mul(WORKGROUP_SIZE)),
);
import { GpuResources } from "../../../../engine/render/compute/GpuResources";
