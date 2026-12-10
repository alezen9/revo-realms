import {
  cos,
  float,
  Fn,
  hash,
  instancedArray,
  instanceIndex,
  mix,
  PI2,
  positionLocal,
  sin,
  smoothstep,
  step,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  AddEquation,
  CustomBlending,
  InstancedMesh,
  OneFactor,
  OneMinusSrcAlphaFactor,
  PlaneGeometry,
  Sphere,
  SpriteNodeMaterial,
  Vector3,
} from "three/webgpu";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { gameTime } from "../../../engine/loop/gameTime";
import { assets } from "../../../engine/assets/Assets";
import { stage } from "../../../engine/render/Stage";

const COUNT = 2048;
const SPEED = 0.5;
const RADIUS = 0.85;
const HEIGHT = 1.85;
const LIFETIME = 1;
const CONE_FACTOR = 1.25;
const SCALE = 0.65;
const BLOOM = 1.5;
const SPARK_SHARE = 0.1;
const MAX_PARTICLE_RADIUS_METERS = RADIUS * 1.05 + 1.25;

export class CampfireFire extends InstancedMesh<
  PlaneGeometry,
  CampfireFireMaterial
> {
  constructor() {
    const compute = new CampfireFireCompute();
    super(new PlaneGeometry(), new CampfireFireMaterial(compute), COUNT);
    this.boundingSphere = new Sphere(
      new Vector3(0, HEIGHT, 0),
      Math.hypot(HEIGHT, MAX_PARTICLE_RADIUS_METERS) + SCALE,
    );
    const task = new ComputeTask({
      label: "Campfire particles",
      init: compute.computeInit,
      update: compute.computeUpdate,
    });
    computePass.add(task, {
      phase: "simulation",
      shouldUpdate: this.isVisibleInView,
    });
  }

  private isVisibleInView = () => stage.isInMainCameraFrustum(this);
}

class CampfireFireCompute {
  // x -> x
  // y -> y
  // z -> z
  // w -> alpha
  readonly data1 = instancedArray(COUNT, "vec4");
  // is spark
  readonly data2 = instancedArray(COUNT, "float");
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

class CampfireFireMaterial extends SpriteNodeMaterial {
  constructor(compute: CampfireFireCompute) {
    super();
    this.transparent = true;
    this.depthWrite = false;
    this.blending = CustomBlending;
    this.blendEquation = AddEquation;
    this.blendSrc = OneFactor;
    this.blendDst = OneMinusSrcAlphaFactor;

    const particle = compute.data1.element(instanceIndex);
    const isSpark = compute.data2.element(instanceIndex);
    const firstRandom = hash(instanceIndex.add(9234));
    const secondRandom = hash(instanceIndex.add(33.87));

    this.positionNode = particle.xyz;

    const sparkScale = float(1).sub(isSpark.mul(0.85));
    const baseScale = secondRandom.clamp(0.25, 1);
    this.scaleNode = baseScale.mul(particle.w).mul(sparkScale).mul(SCALE);

    const spriteCorner = vec2(
      step(0.5, firstRandom).mul(0.5),
      step(0.5, secondRandom).mul(0.5),
    );
    const spriteUv = uv().mul(0.5).add(spriteCorner);
    const sprite = texture(assets.resources.fireSprites, spriteUv);

    const gold = vec3(0.72, 0.62, 0.08).mul(2).toConst();
    const deepRed = vec3(1, 0.1, 0).mul(4).toConst();
    const black = vec3(0).toConst();

    const effectiveHeight = mix(HEIGHT, HEIGHT * 2, isSpark);
    const heightRatio = positionLocal.y.div(effectiveHeight);
    const heightFactor = smoothstep(0, 1, heightRatio).pow(2);
    const lowerColor = mix(gold, deepRed, smoothstep(0, 0.25, heightFactor));
    const fireColor = mix(lowerColor, black, smoothstep(0.9, 1, heightFactor));
    // 0 -> additive, 1 -> normal
    const isNormalBlend = step(0.65, secondRandom);
    const lowFlame = float(1).sub(smoothstep(0, 0.85, heightFactor));
    const blendFactor = isNormalBlend.mul(lowFlame);
    const alphaScale = float(0.5).toConst();
    const alphaBlend = sprite.r.mul(blendFactor).mul(alphaScale);
    const particleColor = mix(fireColor, deepRed, isSpark);
    this.colorNode = particleColor.mul(alphaBlend).mul(BLOOM);
    this.alphaTest = 0.1;
    this.opacityNode = particle.w.mul(sprite.r).mul(alphaScale);
  }
}
