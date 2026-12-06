import type { Assets } from "../../engine/assets/Assets";
import type { Wind } from "../Wind";
import {
  float,
  floor,
  Fn,
  hash,
  If,
  instancedArray,
  instanceIndex,
  mix,
  mod,
  step,
  texture,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

import { gameTime } from "../../engine/loop/gameTime";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../environment/terrain";
import { config, uniforms } from "./windParticlesConfig";

const {
  PARTICLE_COUNT,
  PARTICLES_PER_SIDE,
  VARIATION_SEED_OFFSET,
  PARTICLE_SPACING,
  FIELD_HALF_SIZE,
  PARTICLE_LIFETIME,
  RESPAWN_DELAY,
  FIELD_SIZE,
  PARTICLE_SPEED,
  WORKGROUP_SIZE,
} = config;

export class WindParticlesCompute {
  // x -> local offset x
  // y -> world height (0 outside grass)
  // z -> local offset z
  // w -> age (negative during the respawn delay)
  readonly data1 = instancedArray(PARTICLE_COUNT, "vec4");
  readonly computeInit;
  readonly computeUpdate;
  private readonly maxTerrainHeight;

  constructor(
    private readonly assets: Assets,
    private readonly wind: Wind,
  ) {
    this.data1.value.name = "windParticles.particles";
    const maxTerrainHeight = Math.ceil(assets.resources.heightfield.maxHeight);
    this.maxTerrainHeight = float(maxTerrainHeight);
    const workgroup = [WORKGROUP_SIZE];
    this.computeInit = this.initParticles().compute(PARTICLE_COUNT, workgroup);
    this.computeUpdate = this.updateParticles().compute(
      PARTICLE_COUNT,
      workgroup,
    );
  }

  private initParticles = Fn(() => {
    const data = this.data1.element(instanceIndex);
    const particleIndex = float(instanceIndex);
    const row = floor(particleIndex.div(PARTICLES_PER_SIDE));
    const col = particleIndex.sub(row.mul(PARTICLES_PER_SIDE));
    const seed = hash(particleIndex);
    const variation = hash(particleIndex.add(VARIATION_SEED_OFFSET));
    const offsetX = col.add(seed).mul(PARTICLE_SPACING).sub(FIELD_HALF_SIZE);
    const offsetZ = row
      .add(variation)
      .mul(PARTICLE_SPACING)
      .sub(FIELD_HALF_SIZE);
    const worldPosition = vec3(offsetX, 0, offsetZ).add(
      uniforms.uPlayerPosition,
    );
    const mapUv = computeMapUvByPosition(worldPosition.xz);
    const terrainHeight = sampleTerrainHeight(
      worldPosition.xz,
      texture(this.assets.resources.heightfield.texture),
    );
    const grassMapValue = texture(this.assets.resources.terrainMasks, mapUv).g;
    const isSpawnValid = step(0.25, grassMapValue);
    const heightOffset = mix(0.25, uniforms.uHeight.mul(0.85), variation);
    const spawnHeight = terrainHeight.add(heightOffset).mul(isSpawnValid);
    const age = seed.mul(PARTICLE_LIFETIME + RESPAWN_DELAY).sub(RESPAWN_DELAY);

    data.assign(vec4(offsetX, spawnHeight, offsetZ, age));
  });

  private updateParticles = Fn(() => {
    const data = this.data1.element(instanceIndex);
    const particleIndex = float(instanceIndex);
    const seed = hash(particleIndex);
    const variation = hash(particleIndex.add(VARIATION_SEED_OFFSET));
    const sideDirection = vec2(
      this.wind.uDirection.y.negate(),
      this.wind.uDirection.x,
    );
    const age = data.w.add(uniforms.uDelta.mul(uniforms.uSpeed));
    const isAlive = step(0, age);
    const lifetime = mix(
      PARTICLE_LIFETIME * 0.82,
      PARTICLE_LIFETIME * 1.18,
      variation,
    );
    const unwrappedOffset = data.xz.sub(uniforms.uPlayerDeltaXZ);
    const wrappedOffsetX = mod(
      unwrappedOffset.x.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const wrappedOffsetZ = mod(
      unwrappedOffset.y.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const wrappedOffset = vec3(wrappedOffsetX, 0, wrappedOffsetZ);
    const worldPosition = wrappedOffset.add(uniforms.uPlayerPosition);
    const flowUv = worldPosition.xz
      .mul(0.018)
      .add(vec2(gameTime.mul(0.035), gameTime.mul(0.021)));
    const flow = texture(this.assets.resources.noiseAtlas, flowUv);
    const forwardVelocity = float(PARTICLE_SPEED)
      .mul(uniforms.uSpeed)
      .mul(mix(0.78, 1.42, seed))
      .mul(mix(0.78, 1.22, flow.b))
      .mul(mix(0.6, 1.15, this.wind.uIntensityDirectional));
    const sideVelocity = flow.r
      .mul(2)
      .sub(1)
      .mul(mix(5, 13, variation))
      .mul(uniforms.uTurbulence)
      .mul(uniforms.uSpeed)
      .mul(mix(0.4, 1, this.wind.uIntensityDirectional));
    const travel = this.wind.uDirection
      .mul(forwardVelocity)
      .add(sideDirection.mul(sideVelocity))
      .mul(uniforms.uDelta)
      .mul(isAlive);
    const travelledOffset = wrappedOffset.xz.add(travel);
    const positionX = mod(
      travelledOffset.x.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const positionZ = mod(
      travelledOffset.y.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const isSpawnValid = step(0.001, data.y);
    const verticalFlow = flow.g.mul(2).sub(1);
    const seedResponse = mix(0.35, 0.9, seed);
    const windResponse = mix(0.45, 1.1, this.wind.uIntensityDirectional);
    const verticalVelocity = verticalFlow
      .mul(seedResponse)
      .mul(uniforms.uTurbulence)
      .mul(uniforms.uSpeed)
      .mul(windResponse);
    const maxHeight = uniforms.uHeight.add(this.maxTerrainHeight);
    const verticalStep = verticalVelocity.mul(uniforms.uDelta).mul(isAlive);
    const nextHeight = data.y.add(verticalStep).clamp(0.12, maxHeight);

    data.x = positionX;
    data.y = nextHeight.mul(isSpawnValid);
    data.z = positionZ;
    data.w = age;

    const isExpired = step(lifetime, age);
    If(isExpired, () => {
      const row = floor(particleIndex.div(PARTICLES_PER_SIDE));
      const col = particleIndex.sub(row.mul(PARTICLES_PER_SIDE));
      const spawnForward = row
        .add(seed)
        .div(PARTICLES_PER_SIDE)
        .mul(FIELD_HALF_SIZE)
        .sub(FIELD_HALF_SIZE);
      const spawnSide = col
        .add(variation)
        .div(PARTICLES_PER_SIDE)
        .mul(FIELD_SIZE)
        .sub(FIELD_HALF_SIZE);
      const spawnPosition = this.wind.uDirection
        .mul(spawnForward)
        .add(sideDirection.mul(spawnSide));
      const spawnWorldPosition = vec3(spawnPosition.x, 0, spawnPosition.y).add(
        uniforms.uPlayerPosition,
      );
      const spawnMapUv = computeMapUvByPosition(spawnWorldPosition.xz);
      const terrainHeight = sampleTerrainHeight(
        spawnWorldPosition.xz,
        texture(this.assets.resources.heightfield.texture),
      );
      const spawnGrassMapValue = texture(
        this.assets.resources.terrainMasks,
        spawnMapUv,
      ).g;
      const isSpawnValid = step(0.25, spawnGrassMapValue);
      const heightOffset = mix(0.25, uniforms.uHeight.mul(0.85), variation);
      const spawnHeight = terrainHeight.add(heightOffset).mul(isSpawnValid);
      const respawnAge = variation.mul(RESPAWN_DELAY).negate();

      data.assign(
        vec4(spawnPosition.x, spawnHeight, spawnPosition.y, respawnAge),
      );
    });
  });
}
