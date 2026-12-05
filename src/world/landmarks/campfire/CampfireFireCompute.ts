import {
  cos,
  float,
  Fn,
  hash,
  instancedArray,
  instanceIndex,
  mix,
  PI2,
  sin,
  smoothstep,
  step,
  vec4,
} from "three/tsl";
import { gameTime } from "../../../engine/loop/gameTime";
import { GpuResources } from "../../../engine/render/compute/GpuResources";
import { config } from "./campfireFireConfig";

const { COUNT, SPARK_SHARE, SPEED, LIFETIME, HEIGHT, CONE_FACTOR, RADIUS } =
  config;

export class CampfireFireCompute {
  // x -> x
  // y -> y
  // z -> z
  // w -> alpha
  readonly data1 = instancedArray(COUNT, "vec4");
  // is spark
  readonly data2 = instancedArray(COUNT, "float");
  readonly resources = new GpuResources(this.data1.value, this.data2.value);
  readonly computeInit;
  readonly computeUpdate;

  constructor() {
    this.computeInit = this.initSparks().compute(COUNT);
    this.computeUpdate = this.updateParticles().compute(COUNT);
  }

  private initSparks = Fn(() => {
    const sparkRoll = hash(instanceIndex.add(12345));
    const isSpark = step(1 - SPARK_SHARE, sparkRoll);
    this.data2.element(instanceIndex).assign(isSpark);
  });

  private updateParticles = Fn(() => {
    const isSpark = this.data2.element(instanceIndex);

    const randomSeed = hash(instanceIndex);
    const particleSpeed = mix(SPEED, SPEED * 0.5, isSpark);
    const lifetime = mix(LIFETIME, LIFETIME * 0.65, isSpark);

    const ageOffset = randomSeed.mul(lifetime);
    const age = gameTime.mul(particleSpeed).add(ageOffset).mod(lifetime);
    const progress = age.div(lifetime);
    const remainingProgress = float(1).sub(progress);
    const verticalEase = float(1).sub(remainingProgress.pow(2));
    const effectiveHeight = mix(HEIGHT, HEIGHT * 2, isSpark);
    const y = verticalEase.mul(effectiveHeight);

    const randomAngle = hash(instanceIndex.add(7890)).mul(PI2);
    const radiusSeed = hash(instanceIndex.add(5678));
    const radiusFalloff = float(1).sub(radiusSeed).pow(2);
    const randomRadius = float(1).sub(radiusFalloff);

    const coneFalloff = float(1).sub(verticalEase.mul(CONE_FACTOR));
    const squish = smoothstep(0, 0.35, verticalEase);
    const breathingWave = sin(gameTime.mul(0.5));
    const breathing = breathingWave.mul(0.05).add(1);
    const squishedRadius = mix(RADIUS * 0.25, RADIUS, squish);
    const effectiveRadius = squishedRadius.mul(coneFalloff).mul(breathing);

    const particleRadius = randomRadius.mul(effectiveRadius);
    const swirlSign = step(0.5, randomAngle).mul(2).sub(1);
    const swirlTurn = progress.mul(PI2).mul(0.05).mul(swirlSign);
    const swirlAngle = randomAngle.add(swirlTurn);

    const expansion = mix(1, 1.25, isSpark);
    const wiggle = randomSeed.sub(0.5).mul(0.05).mul(progress);
    const sparkExpansion = smoothstep(0, 0.75, progress).mul(isSpark);
    const expansionOffset = sparkExpansion.mul(expansion);
    const dynamicRadius = particleRadius.add(expansionOffset);

    const wiggledAngle = swirlAngle.add(wiggle);
    const x = cos(wiggledAngle).mul(dynamicRadius);
    const z = sin(wiggledAngle).mul(dynamicRadius);

    const heightProgress = y.div(effectiveHeight);
    const fadeIn = smoothstep(0, 0.5, heightProgress);
    const fadeOutRamp = smoothstep(0.5, 1, heightProgress);
    const fadeOut = float(1).sub(fadeOutRamp);
    const alpha = fadeIn.mul(fadeOut);

    this.data1.element(instanceIndex).assign(vec4(x, y, z, alpha));
  });
}
