import { Color, Vector2, Vector3 } from "three/webgpu";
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
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";

import { uGameTime } from "../../engine/loop/gameTime";
import {
  computeMapUvByPosition,
  sampleTerrainHeight,
} from "../terrain/heightfield";
import { assets } from "../../engine/assets/Assets";
import { wind } from "../Wind";

const PARTICLES_PER_SIDE = 64;
export const PARTICLE_COUNT = PARTICLES_PER_SIDE * PARTICLES_PER_SIDE;
const FIELD_SIZE = 170;
const FIELD_HALF_SIZE = FIELD_SIZE / 2;
const PARTICLE_SPACING = FIELD_SIZE / PARTICLES_PER_SIDE;
export const PARTICLE_LIFETIME = 6.4;
const PARTICLE_SPEED = 30;
const RESPAWN_DELAY = 2.4;
export const VARIATION_SEED_OFFSET = 2048;
const WORKGROUP_SIZE = 64;

export const particleUniforms = {
  uPlayerDeltaXZ: uniform(new Vector2(0, 0)),
  uPlayerPosition: uniform(new Vector3()),
  uDelta: uniform(0),
  uColor: uniform(new Color().setRGB(0.27, 0.31, 0.28)),
  uSpeed: uniform(0.5),
  uTurbulence: uniform(1.75),
  uHeight: uniform(3.3),
  uSize: uniform(0.6),
};

export class WindParticlesCompute {
  // x -> local offset x
  // y -> world height (0 outside grass)
  // z -> local offset z
  // w -> age (negative during the respawn delay)
  readonly data1 = instancedArray(PARTICLE_COUNT, "vec4");
  readonly computeInit;
  readonly computeUpdate;
  private readonly maxTerrainHeight;

  constructor() {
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
      particleUniforms.uPlayerPosition,
    );
    const mapUv = computeMapUvByPosition(worldPosition.xz);
    const terrainHeight = sampleTerrainHeight(
      worldPosition.xz,
      texture(assets.resources.heightfield.texture),
    );
    const grassMapValue = texture(assets.resources.terrainMasks, mapUv).g;
    const isSpawnValid = step(0.25, grassMapValue);
    const heightOffset = mix(
      0.25,
      particleUniforms.uHeight.mul(0.85),
      variation,
    );
    const spawnHeight = terrainHeight.add(heightOffset).mul(isSpawnValid);
    const age = seed.mul(PARTICLE_LIFETIME + RESPAWN_DELAY).sub(RESPAWN_DELAY);

    data.assign(vec4(offsetX, spawnHeight, offsetZ, age));
  });

  private updateParticles = Fn(() => {
    const data = this.data1.element(instanceIndex);
    const particleIndex = float(instanceIndex);
    const seed = hash(particleIndex);
    const variation = hash(particleIndex.add(VARIATION_SEED_OFFSET));
    const sideDirection = vec2(wind.uDirection.y.negate(), wind.uDirection.x);
    const age = data.w.add(
      particleUniforms.uDelta.mul(particleUniforms.uSpeed),
    );
    const isAlive = step(0, age);
    const lifetime = mix(
      PARTICLE_LIFETIME * 0.82,
      PARTICLE_LIFETIME * 1.18,
      variation,
    );
    const unwrappedOffset = data.xz.sub(particleUniforms.uPlayerDeltaXZ);
    const wrappedOffsetX = mod(
      unwrappedOffset.x.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const wrappedOffsetZ = mod(
      unwrappedOffset.y.add(FIELD_HALF_SIZE),
      FIELD_SIZE,
    ).sub(FIELD_HALF_SIZE);
    const wrappedOffset = vec3(wrappedOffsetX, 0, wrappedOffsetZ);
    const worldPosition = wrappedOffset.add(particleUniforms.uPlayerPosition);
    const flowUv = worldPosition.xz
      .mul(0.018)
      .add(vec2(uGameTime.mul(0.035), uGameTime.mul(0.021)));
    const flow = texture(assets.resources.noise, flowUv);
    const forwardVelocity = float(PARTICLE_SPEED)
      .mul(particleUniforms.uSpeed)
      .mul(mix(0.78, 1.42, seed))
      .mul(mix(0.78, 1.22, flow.b))
      .mul(mix(0.6, 1.15, wind.uIntensityDirectional));
    const sideVelocity = flow.r
      .mul(2)
      .sub(1)
      .mul(mix(5, 13, variation))
      .mul(particleUniforms.uTurbulence)
      .mul(particleUniforms.uSpeed)
      .mul(mix(0.4, 1, wind.uIntensityDirectional));
    const travel = wind.uDirection
      .mul(forwardVelocity)
      .add(sideDirection.mul(sideVelocity))
      .mul(particleUniforms.uDelta)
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
    const windResponse = mix(0.45, 1.1, wind.uIntensityDirectional);
    const verticalVelocity = verticalFlow
      .mul(seedResponse)
      .mul(particleUniforms.uTurbulence)
      .mul(particleUniforms.uSpeed)
      .mul(windResponse);
    const maxHeight = particleUniforms.uHeight.add(this.maxTerrainHeight);
    const verticalStep = verticalVelocity
      .mul(particleUniforms.uDelta)
      .mul(isAlive);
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
      const spawnPosition = wind.uDirection
        .mul(spawnForward)
        .add(sideDirection.mul(spawnSide));
      const spawnWorldPosition = vec3(spawnPosition.x, 0, spawnPosition.y).add(
        particleUniforms.uPlayerPosition,
      );
      const spawnMapUv = computeMapUvByPosition(spawnWorldPosition.xz);
      const terrainHeight = sampleTerrainHeight(
        spawnWorldPosition.xz,
        texture(assets.resources.heightfield.texture),
      );
      const spawnGrassMapValue = texture(
        assets.resources.terrainMasks,
        spawnMapUv,
      ).g;
      const isSpawnValid = step(0.25, spawnGrassMapValue);
      const heightOffset = mix(
        0.25,
        particleUniforms.uHeight.mul(0.85),
        variation,
      );
      const spawnHeight = terrainHeight.add(heightOffset).mul(isSpawnValid);
      const respawnAge = variation.mul(RESPAWN_DELAY).negate();

      data.assign(
        vec4(spawnPosition.x, spawnHeight, spawnPosition.y, respawnAge),
      );
    });
  });
}
