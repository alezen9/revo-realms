import {
  float,
  Fn,
  hash,
  If,
  mix,
  instancedArray,
  instanceIndex,
  mod,
  Return,
  texture,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import { assets, environment, graphics } from "../../../systems";
import { gameDeltaTime, gameTime } from "../../../systems/time/gameTime";
import { computeWindFieldUv, computeWindVelocity } from "../../../shaders/wind";
import {
  config as weatherConfig,
  uniforms as weatherUniforms,
  WEATHER_KIND,
} from "../weatherConfig";
import { config, uniforms } from "./snowConfig";

const {
  POOL_SIZE,
  SLOWEST_CRYSTAL_FALL_SPEED,
  FASTEST_CRYSTAL_FALL_SPEED,
  SLOWEST_AGGREGATE_FALL_SPEED,
  FASTEST_AGGREGATE_FALL_SPEED,
  FLUTTER_SPEED,
  FLUTTER_ATLAS_UV_PER_SECOND,
} = config;
const { BOX_SIZE, FADE_SECONDS, WORKGROUP_SIZE } = weatherConfig;

export class SnowCompute {
  // x -> x
  // y -> height
  // z -> z
  // w -> life, fades in while it snows and out when it stops
  readonly data1 = instancedArray(POOL_SIZE, "vec4");
  readonly computeInit;
  readonly computeUpdate;

  constructor() {
    this.data1.value.name = "snow.flakes";
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = Fn(this.initFlakes)().compute(POOL_SIZE, workgroup);
    this.computeUpdate = Fn(this.updateFlakes)().compute(POOL_SIZE, workgroup);
  }

  setActiveCount(count: number) {
    this.computeUpdate.count = count;
  }

  private initFlakes = () => {
    const xSeed = instanceIndex.add(POOL_SIZE);
    const heightSeed = instanceIndex.add(POOL_SIZE * 2);
    const zSeed = instanceIndex.add(POOL_SIZE * 3);
    const xRoll = hash(xSeed);
    const heightRoll = hash(heightSeed);
    const zRoll = hash(zSeed);
    const offset = vec2(xRoll, zRoll).sub(0.5).mul(BOX_SIZE);
    const height = heightRoll.mul(BOX_SIZE);
    this.data1
      .element(instanceIndex)
      .assign(vec4(offset.x, height, offset.y, 0));
  };

  private updateFlakes = () => {
    const { uKind, uBoxCenter, uBoxTop, uBoxBottom, uRespawnSeed } =
      weatherUniforms;
    const flake = this.data1.element(instanceIndex);

    const isSnowing = uKind.equal(WEATHER_KIND.snow);
    const fadeDirection = isSnowing.select(float(1), float(-1));
    const fadeStep = gameDeltaTime.div(FADE_SECONDS).mul(fadeDirection);
    const life = flake.w.add(fadeStep).clamp().toVar();
    flake.w.assign(life);
    If(life.equal(0), () => {
      Return();
    });

    const position = flake.xyz.toVar();
    const flakeRoll = hash(instanceIndex);
    const crystalFallSpeed = mix(
      SLOWEST_CRYSTAL_FALL_SPEED,
      FASTEST_CRYSTAL_FALL_SPEED,
      flakeRoll,
    );
    const aggregateFallSpeed = mix(
      SLOWEST_AGGREGATE_FALL_SPEED,
      FASTEST_AGGREGATE_FALL_SPEED,
      flakeRoll,
    );
    const fallSpeed = mix(
      crystalFallSpeed,
      aggregateFallSpeed,
      uniforms.uAggregation,
    );
    const windFieldUv = computeWindFieldUv(
      position.xz,
      environment.uWindTravel,
      environment.uWindFieldSize,
    );
    const windSample = texture(assets.resources.noiseAtlas, windFieldUv);
    const windVelocity = computeWindVelocity(
      windSample,
      environment.uAmbientWindVelocity,
      environment.uWindVariation,
    );
    const driftVelocity = windVelocity.mul(uniforms.uWindDrift);
    const flutterSeedX = instanceIndex.add(POOL_SIZE * 4);
    const flutterSeedZ = instanceIndex.add(POOL_SIZE * 5);
    const flutterPhaseX = hash(flutterSeedX);
    const flutterPhaseZ = hash(flutterSeedZ);
    const flutterPhase = vec2(flutterPhaseX, flutterPhaseZ);
    const flutterTravel = gameTime.mul(FLUTTER_ATLAS_UV_PER_SECOND);
    const flutterUv = flutterPhase.add(flutterTravel);
    const flutterSample = texture(assets.resources.noiseAtlas, flutterUv);
    const flutterVelocity = flutterSample.rg.mul(2).sub(1).mul(FLUTTER_SPEED);
    const horizontal = driftVelocity.add(flutterVelocity);
    const fallVelocity = fallSpeed.negate();
    const velocity = vec3(horizontal.x, fallVelocity, horizontal.y);

    const step = velocity.mul(gameDeltaTime);
    const travelled = position.add(step);
    const boxMin = uBoxCenter.sub(BOX_SIZE / 2);
    const boxOffset = travelled.xz.sub(boxMin);
    const wrappedOffset = mod(boxOffset, BOX_SIZE);
    const wrappedXZ = boxMin.add(wrappedOffset);
    const boxHeight = uBoxTop.sub(uBoxBottom);
    const heightOffset = travelled.y.sub(uBoxBottom);
    const wrappedHeightOffset = mod(heightOffset, boxHeight);
    const fallingHeight = uBoxBottom.add(wrappedHeightOffset);
    const fallingPosition = vec3(wrappedXZ.x, fallingHeight, wrappedXZ.y);

    const surface = graphics.surfaceHeight.sampleSurface(wrappedXZ);
    const isBelowSurface = fallingHeight.lessThanEqual(surface.height);
    const isUnderground = surface.isInside.and(isBelowSurface);
    const wasAboveSurface = position.y.greaterThan(surface.height);
    const isBuried = isUnderground.and(wasAboveSurface.not());
    const respawnSeed = instanceIndex.add(uRespawnSeed);
    const respawnSeedZ = respawnSeed.add(POOL_SIZE);
    const respawnSeedHeight = respawnSeed.add(POOL_SIZE * 2);
    const respawnRollX = hash(respawnSeed);
    const respawnRollZ = hash(respawnSeedZ);
    const respawnRollHeight = hash(respawnSeedHeight);
    const respawnRolls = vec2(respawnRollX, respawnRollZ);
    const respawnOffset = respawnRolls.mul(BOX_SIZE);
    const respawnXZ = boxMin.add(respawnOffset);
    const buriedDrop = respawnRollHeight.mul(boxHeight);
    const respawnDrop = isBuried.select(buriedDrop, float(0));
    const respawnHeight = uBoxTop.sub(respawnDrop);
    const respawnPosition = vec3(respawnXZ.x, respawnHeight, respawnXZ.y);

    const nextPosition = isUnderground.select(respawnPosition, fallingPosition);
    flake.assign(vec4(nextPosition, life));
  };
}
