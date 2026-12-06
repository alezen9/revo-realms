import type { Assets } from "../../engine/assets/Assets";
import {
  Fn,
  Loop,
  PI2,
  abs,
  clamp,
  cos,
  exp,
  float,
  floor,
  hash,
  instanceIndex,
  instancedArray,
  max,
  mix,
  sin,
  smoothstep,
  step,
  texture,
  vec2,
  vec4,
} from "three/tsl";

import { gameDeltaTime, gameTime } from "../../engine/loop/gameTime";
import { sampleTerrainHeight } from "../environment/terrain";
import { realmConfig } from "../realmConfig";
import { config, uniforms } from "./butterfliesConfig";

const {
  COUNT,
  SPAWN,
  ATLAS_CELLS,
  SIZE_VARIATION,
  SPEED_VARIATION,
  HUE_VARIATION,
  BRIGHTNESS_VARIATION,
  CRUISE_HEIGHT,
  HEIGHT_DRIFT,
  FLAPS_PER_SECOND,
  FLAPS_PER_BURST,
  FLAPS_PER_CYCLE,
  SURGE,
  GLIDE_BLEND_IN_FLAPS,
  STROKE_BOB,
  WING_ANGLE,
  WANDER_TURN_RATE,
  WANDER_NOISE_SPEED,
  ROAM,
  BANK,
  FLEE,
} = config;

export class ButterfliesCompute {
  // x -> x
  // y -> flight height
  // z -> z
  // w -> wing angle
  readonly data1 = instancedArray(COUNT, "vec4");
  // x -> direction x
  // y -> direction z
  // z -> bank angle
  // w -> size variation
  readonly data2 = instancedArray(COUNT, "vec4");
  // x -> atlas cell
  // y -> hue shift
  // z -> brightness
  // w -> fear
  readonly data3 = instancedArray(COUNT, "vec4");
  readonly computeInit;
  readonly computeUpdate;
  // x -> speed variation
  // y -> flaps per second
  // z -> cruise height
  // w -> wander noise origin u
  private readonly data4 = instancedArray(COUNT, "vec4");
  // wander noise origin v
  private readonly data5 = instancedArray(COUNT, "float");

  constructor(private readonly assets: Assets) {
    this.computeInit = this.initButterflies().compute(COUNT);
    this.computeUpdate = this.updateButterflies().compute(COUNT);
  }

  private initButterflies = Fn(() => {
    const spawnUv = vec2(0).toVar();
    const hasSpawned = float(0).toVar();
    Loop(SPAWN.attempts, ({ i }) => {
      const attempt = float(instanceIndex).mul(SPAWN.attempts).add(float(i));
      const attemptForV = attempt.add(COUNT * SPAWN.attempts);
      const candidateU = hash(attempt);
      const candidateV = hash(attemptForV);
      const candidateUv = vec2(candidateU, candidateV);
      const fields = texture(this.assets.resources.terrainFields, candidateUv);
      const bloom = fields.r.add(fields.g).add(fields.b).add(fields.a);
      const isFlowerSpot = step(SPAWN.bloom, bloom);
      spawnUv.assign(mix(candidateUv, spawnUv, hasSpawned));
      hasSpawned.assign(max(hasSpawned, isFlowerSpot));
    });
    const spawnPosition = spawnUv
      .mul(realmConfig.MAP_SIZE)
      .sub(realmConfig.HALF_MAP_SIZE);
    const terrainHeight = sampleTerrainHeight(
      spawnPosition,
      texture(this.assets.resources.heightfield.texture),
    );
    const groundHeight = max(terrainHeight, 0);

    const speedSeed = instanceIndex.add(1);
    const flapRateSeed = instanceIndex.add(2);
    const cruiseHeightSeed = instanceIndex.add(3);
    const atlasCellSeed = instanceIndex.add(4);
    const hueSeed = instanceIndex.add(5);
    const brightnessSeed = instanceIndex.add(6);
    const headingSeed = instanceIndex.add(7);
    const noiseOriginSeedU = instanceIndex.add(8);
    const noiseOriginSeedV = instanceIndex.add(9);
    const sizeRoll = hash(instanceIndex);
    const speedRoll = hash(speedSeed);
    const flapRateRoll = hash(flapRateSeed);
    const cruiseHeightRoll = hash(cruiseHeightSeed);
    const atlasCellRoll = hash(atlasCellSeed);
    const hueRoll = hash(hueSeed);
    const brightnessRoll = hash(brightnessSeed);
    const headingRoll = hash(headingSeed);
    const noiseOriginU = hash(noiseOriginSeedU);
    const noiseOriginV = hash(noiseOriginSeedV);

    const sizeVariation = mix(SIZE_VARIATION.min, SIZE_VARIATION.max, sizeRoll);
    const speedVariation = mix(
      SPEED_VARIATION.min,
      SPEED_VARIATION.max,
      speedRoll,
    );
    const flapsPerSecond = mix(
      FLAPS_PER_SECOND.min,
      FLAPS_PER_SECOND.max,
      flapRateRoll,
    );
    const cruiseHeight = mix(
      CRUISE_HEIGHT.min,
      CRUISE_HEIGHT.max,
      cruiseHeightRoll,
    );
    const atlasCellIndex = atlasCellRoll.mul(ATLAS_CELLS);
    const atlasCell = floor(atlasCellIndex);
    const hueShift = mix(-HUE_VARIATION, HUE_VARIATION, hueRoll);
    const brightness = mix(
      BRIGHTNESS_VARIATION.min,
      BRIGHTNESS_VARIATION.max,
      brightnessRoll,
    );
    const heading = headingRoll.mul(PI2);
    const directionX = sin(heading);
    const directionZ = cos(heading);
    const flightHeight = groundHeight.add(cruiseHeight);

    const data1 = vec4(
      spawnPosition.x,
      flightHeight,
      spawnPosition.y,
      WING_ANGLE.glide,
    );
    const data2 = vec4(directionX, directionZ, 0, sizeVariation);
    const data3 = vec4(atlasCell, hueShift, brightness, 0);
    const data4 = vec4(
      speedVariation,
      flapsPerSecond,
      cruiseHeight,
      noiseOriginU,
    );
    this.data1.element(instanceIndex).assign(data1);
    this.data2.element(instanceIndex).assign(data2);
    this.data3.element(instanceIndex).assign(data3);
    this.data4.element(instanceIndex).assign(data4);
    this.data5.element(instanceIndex).assign(noiseOriginV);
  });

  private updateButterflies = Fn(() => {
    const data1 = this.data1.element(instanceIndex);
    const data2 = this.data2.element(instanceIndex);
    const data3 = this.data3.element(instanceIndex);
    const data4 = this.data4.element(instanceIndex);
    const noiseOriginV = this.data5.element(instanceIndex);
    const positionXZ = data1.xz;
    const direction = data2.xy;
    const sizeVariation = data2.w;
    const fear = data3.w;
    const speedVariation = data4.x;
    const flapsPerSecond = data4.y;
    const cruiseHeight = data4.z;
    const noiseOriginU = data4.w;
    const turnSide = vec2(direction.y, direction.x.negate());

    const awayFromPlayer = positionXZ.sub(uniforms.uPlayerPosition.xz);
    const playerDistance = awayFromPlayer.length();
    const isPlayerNear = step(playerDistance, FLEE.radius);
    const fearRate = mix(FLEE.calmRate, FLEE.alarmRate, isPlayerNear);
    const fearDecayExponent = fearRate.mul(gameDeltaTime).negate();
    const fearDecay = exp(fearDecayExponent);
    const fearBlend = float(1).sub(fearDecay);
    const nextFear = mix(fear, isPlayerNear, fearBlend);

    const flapPhaseOffset = noiseOriginU.mul(FLAPS_PER_CYCLE);
    const flapCount = gameTime.mul(flapsPerSecond).add(flapPhaseOffset);
    const cyclePosition = flapCount.mod(FLAPS_PER_CYCLE);
    const isGliding = step(FLAPS_PER_BURST, cyclePosition);
    const burstProgress = smoothstep(0, FLAPS_PER_BURST, cyclePosition);
    const glideProgress = smoothstep(
      FLAPS_PER_BURST,
      FLAPS_PER_CYCLE,
      cyclePosition,
    );
    const burstSurge = mix(SURGE.slowest, SURGE.fastest, burstProgress);
    const glideSurge = mix(SURGE.fastest, SURGE.slowest, glideProgress);
    const surge = mix(burstSurge, glideSurge, isGliding);
    const calmSpeed = uniforms.uSpeed.mul(speedVariation).mul(surge);
    const speed = mix(calmSpeed, FLEE.speed, nextFear);

    const flapAngle = flapCount.mul(PI2);
    const wingStroke = cos(flapAngle).mul(0.5).add(0.5);
    const flappingAngle = mix(WING_ANGLE.down, WING_ANGLE.up, wingStroke);
    const glideIn = smoothstep(
      FLAPS_PER_BURST,
      FLAPS_PER_BURST + GLIDE_BLEND_IN_FLAPS,
      cyclePosition,
    );
    const glideOut = smoothstep(
      FLAPS_PER_CYCLE - GLIDE_BLEND_IN_FLAPS,
      FLAPS_PER_CYCLE,
      cyclePosition,
    );
    const glideHold = float(1).sub(glideOut);
    const glide = glideIn.mul(glideHold);
    const wingAngle = mix(flappingAngle, WING_ANGLE.glide, glide);
    const flapping = float(1).sub(glide);
    const strokeLift = float(0.5).sub(wingStroke);
    const strokeBob = strokeLift.mul(STROKE_BOB).mul(flapping);

    const noiseOrigin = vec2(noiseOriginU, noiseOriginV);
    const noiseDrift = gameTime.mul(WANDER_NOISE_SPEED);
    const wanderNoiseUv = noiseOrigin.add(noiseDrift);
    const wanderNoise = texture(
      this.assets.resources.noiseAtlas,
      wanderNoiseUv,
    ).g;
    const wanderWeight = mix(1, FLEE.wanderWeight, nextFear);
    const wanderTurnRate = wanderNoise
      .sub(0.5)
      .mul(WANDER_TURN_RATE)
      .mul(wanderWeight);

    const distancePastMapEdge = max(abs(positionXZ.x), abs(positionXZ.y)).sub(
      realmConfig.HALF_MAP_SIZE,
    );
    const roamLeash = smoothstep(0, ROAM.margin, distancePastMapEdge);
    const homeDirection = positionXZ.negate().normalize();
    const homePull = homeDirection.mul(ROAM.homeTurnRate).mul(roamLeash);

    const awayDirection = awayFromPlayer.div(playerDistance);
    const threatReach = playerDistance.div(FLEE.radius * FLEE.fadeRadii);
    const threatCloseness = float(1).sub(threatReach);
    const threat = clamp(threatCloseness, 0, 1);
    const fleeStrength = threat.mul(nextFear).mul(FLEE.turnRate);
    const fleePull = awayDirection.mul(fleeStrength);

    const wanderPull = turnSide.mul(wanderTurnRate);
    const steering = wanderPull.add(homePull).add(fleePull);
    const steeringStep = steering.mul(gameDeltaTime);
    const nextDirection = direction.add(steeringStep).normalize();
    const directionChange = nextDirection.sub(direction);
    const turnRate = directionChange.dot(turnSide).div(gameDeltaTime);
    const bankTurn = turnRate.mul(BANK.perTurnRate);
    const bankAngle = clamp(bankTurn, -BANK.max, BANK.max);

    const travelDistance = speed.mul(gameDeltaTime);
    const travel = nextDirection.mul(travelDistance);
    const nextPositionXZ = positionXZ.add(travel);
    const terrainHeight = sampleTerrainHeight(
      nextPositionXZ,
      texture(this.assets.resources.heightfield.texture),
    );
    const groundHeight = max(terrainHeight, 0);
    const driftTime = gameTime.mul(HEIGHT_DRIFT.speed);
    const driftPhaseOffset = noiseOriginV.mul(PI2);
    const driftPhase = driftTime.add(driftPhaseOffset);
    const heightDrift = sin(driftPhase).mul(HEIGHT_DRIFT.amount);
    const fleeRise = nextFear.mul(FLEE.rise);
    const flightHeight = groundHeight
      .add(cruiseHeight)
      .add(heightDrift)
      .add(fleeRise)
      .add(strokeBob);

    data1.assign(
      vec4(nextPositionXZ.x, flightHeight, nextPositionXZ.y, wingAngle),
    );
    data2.assign(vec4(nextDirection, bankAngle, sizeVariation));
    data3.w.assign(nextFear);
  });
}
