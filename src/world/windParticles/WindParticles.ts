import {
  abs,
  float,
  floor,
  Fn,
  hash,
  instanceIndex,
  instancedArray,
  max,
  mix,
  PI2,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  varying,
  vec2,
  vec4,
} from "three/tsl";
import {
  Color,
  InstancedBufferGeometry,
  Mesh,
  PlaneGeometry,
  SpriteNodeMaterial,
} from "three/webgpu";
import { assets } from "../../engine/assets/Assets";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { uGameDeltaTime, uGameTime } from "../../engine/loop/gameTime";
import { computePass } from "../../engine/render/compute/ComputePass";
import { ComputeTasks } from "../../engine/render/compute/ComputeTask";
import { pipelineWarmup } from "../../engine/render/PipelineWarmup";
import { stage } from "../../engine/render/Stage";
import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { sampleTerrainHeight } from "../terrain/heightfield";
import { wind } from "../Wind";

const COUNT = 2048;
const FIELD_SIZE_IN_METERS = 200;
const FIELD_HALF_SIZE_IN_METERS = FIELD_SIZE_IN_METERS / 2;
const GROUND_CLEARANCE_IN_METERS = 2.5;

const particleUniforms = {
  uSpeedInMetersPerSecond: uniform(18),
  uTurbulence: uniform(3.5),
  uMaxHeightInMeters: uniform(5),
  uReset: uniform(0),
};

export class WindParticles {
  private readonly mesh;
  private readonly computeTask;

  constructor() {
    this.computeTask = new WindParticlesCompute();
    const geometry = new WindParticlesGeometry();
    const material = new WindParticlesMaterial(this.computeTask);
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    stage.mainScene.add(this.mesh);

    computePass.add(this.computeTask, {
      shouldUpdate: this.isVisible,
    });
    pipelineWarmup.registerTask({
      prepare: this.prewarm,
      restore: this.restoreAfterPrewarm,
    });

    if (TOOLING_FLAGS.debug) debugWindParticles(material);
  }

  update = () => {
    const isActive = wind.uIntensityDirectional.value > 0;
    particleUniforms.uReset.value = Number(isActive && !this.mesh.visible);
    this.mesh.visible = isActive;
  };

  private isVisible = () => this.mesh.visible;

  private prewarm = () => {
    this.mesh.visible = true;
    particleUniforms.uReset.value = 1;
    this.computeTask.update();
  };

  private restoreAfterPrewarm = () => {
    this.mesh.visible = false;
    particleUniforms.uReset.value = 0;
  };
}

class WindParticlesGeometry extends InstancedBufferGeometry {
  constructor() {
    super();
    const plane = new PlaneGeometry(1, 1);
    this.setIndex(plane.index);
    for (const [name, attribute] of Object.entries(plane.attributes))
      this.setAttribute(name, attribute);
    this.instanceCount = COUNT;
  }
}

class WindParticlesMaterial extends SpriteNodeMaterial {
  readonly uColor = uniform(
    new Color(0.556, 0.593, 0.566).convertSRGBToLinear(),
  );
  readonly uMinSizeInMeters = uniform(0.045);
  readonly uMaxSizeInMeters = uniform(0.15);

  constructor(compute: WindParticlesCompute) {
    super();
    this.transparent = false;
    this.depthWrite = true;
    this.forceSinglePass = true;

    const state = compute.data.element(instanceIndex);
    const worldPosition = state.xyz;
    const ageInSeconds = state.w;
    const sizeSeed = hash(instanceIndex.add(2048));
    const aspectRatio = mix(0.6, 1.4, hash(instanceIndex.add(4096)));
    const sizeInMeters = mix(
      this.uMinSizeInMeters,
      this.uMaxSizeInMeters,
      sizeSeed.mul(sizeSeed),
    );
    const lifetimeInSeconds = getLifetimeInSeconds();
    const lifeProgress = ageInSeconds.div(lifetimeInSeconds).clamp(0, 1);
    const fadeIn = smoothstep(0, 0.14, lifeProgress);
    const fadeOut = float(1).sub(smoothstep(0.7, 1, lifeProgress));
    const offsetFromPlayerXZ = worldPosition.xz.sub(player.uPosition.xz);
    const forwardDirection = wind.uDirection;
    const lateralDirection = vec2(
      forwardDirection.y.negate(),
      forwardDirection.x,
    );
    const forwardDistance = abs(offsetFromPlayerXZ.dot(forwardDirection));
    const lateralDistance = abs(offsetFromPlayerXZ.dot(lateralDirection));
    const distanceToBoundary = max(forwardDistance, lateralDistance);
    const boundaryFade = float(1).sub(smoothstep(75, 95, distanceToBoundary));
    const visibility = fadeIn
      .mul(fadeOut)
      .mul(boundaryFade)
      .mul(wind.uIntensityDirectional);
    const visibleSizeInMeters = sizeInMeters.mul(visibility);
    const rotationInRadians = hash(instanceIndex.add(6144)).mul(PI2);
    const rotationSpeedInRadiansPerSecond = mix(
      -0.8,
      0.8,
      hash(instanceIndex.add(8192)),
    );
    const rotationOffset = uGameTime.mul(rotationSpeedInRadiansPerSecond);
    this.positionNode = worldPosition;

    this.scaleNode = vec2(
      visibleSizeInMeters,
      visibleSizeInMeters.mul(aspectRatio),
    );

    this.rotationNode = rotationInRadians.add(rotationOffset);

    const brightnessScale = mix(0.6, 1, hash(instanceIndex.add(10240)));
    this.colorNode = this.uColor.mul(varying(brightnessScale));

    const centeredUv = uv().mul(2).sub(1);
    const shapeSkew = varying(mix(-0.24, 0.24, hash(instanceIndex.add(12288))));
    const skewOffset = centeredUv.y.mul(centeredUv.y).mul(shapeSkew);
    const shapePosition = vec2(centeredUv.x.add(skewOffset), centeredUv.y);
    const radiusSquared = shapePosition.dot(shapePosition);
    this.opacityNode = float(1).sub(smoothstep(0.66, 0.95, radiusSquared));

    this.alphaTest = 0.35;
    this.alphaToCoverage = true;
  }
}

class WindParticlesCompute extends ComputeTasks {
  // x -> worldX
  // y -> worldY
  // z -> worldZ
  // w -> ageInSeconds
  readonly data = instancedArray(COUNT, "vec4");

  constructor() {
    super("WindParticles");
  }

  readonly updateNodes = [
    Fn(() => {
      const { uSpeedInMetersPerSecond, uTurbulence, uReset } = particleUniforms;
      const state = this.data.element(instanceIndex);
      const worldPosition = state.xyz.toVar();
      const ageInSeconds = state.w;
      const deltaSeconds = uGameDeltaTime.clamp(0, 0.1);
      const forwardDirection = wind.uDirection;
      const lateralDirection = vec2(
        forwardDirection.y.negate(),
        forwardDirection.x,
      );
      const intensity = wind.uIntensityDirectional;

      const flowUv = worldPosition.xz
        .mul(0.035)
        .add(vec2(uGameTime.mul(0.035), uGameTime.mul(0.021)));
      const flow = texture(assets.resources.noise, flowUv)
        .level(float(3))
        .toVar();
      const speedScale = mix(0.65, 1.35, hash(instanceIndex.add(16384)));
      const intensitySpeedScale = mix(0.6, 1.15, intensity);
      const forwardSpeedInMetersPerSecond = uSpeedInMetersPerSecond
        .mul(speedScale)
        .mul(intensitySpeedScale);
      const lateralDriftFactor = mix(
        -0.18,
        0.18,
        hash(instanceIndex.add(18432)),
      );
      const lateralDrift =
        forwardSpeedInMetersPerSecond.mul(lateralDriftFactor);
      const lateralFlow = flow.r.mul(2).sub(1).mul(uTurbulence).mul(2);
      const lateralVelocityInMetersPerSecond = lateralDrift.add(lateralFlow);
      const forwardVelocity = forwardDirection.mul(
        forwardSpeedInMetersPerSecond,
      );
      const lateralVelocity = lateralDirection.mul(
        lateralVelocityInMetersPerSecond,
      );
      const displacementXZ = forwardVelocity
        .add(lateralVelocity)
        .mul(deltaSeconds);
      const movedWorldPositionXZ = worldPosition.xz.add(displacementXZ).toVar();

      const nextAgeInSeconds = ageInSeconds.add(deltaSeconds);
      const lifetimeInSeconds = getLifetimeInSeconds();
      const isLifetimeExpired = step(lifetimeInSeconds, nextAgeInSeconds);
      const offsetFromPlayerXZ = movedWorldPositionXZ.sub(player.uPosition.xz);
      const forwardDistance = abs(offsetFromPlayerXZ.dot(forwardDirection));
      const lateralDistance = abs(offsetFromPlayerXZ.dot(lateralDirection));
      const isOutsideField = step(
        FIELD_HALF_SIZE_IN_METERS,
        max(forwardDistance, lateralDistance),
      );
      const recycleFactor = max(max(isLifetimeExpired, isOutsideField), uReset);

      const spawnSample = getSpawnSample().toVar();
      const upstreamDistance = mix(
        -FIELD_HALF_SIZE_IN_METERS,
        -85,
        spawnSample.x,
      );
      const initialForwardDistance = spawnSample.x
        .sub(0.5)
        .mul(FIELD_SIZE_IN_METERS);
      const spawnForwardDistance = mix(
        upstreamDistance,
        initialForwardDistance,
        uReset,
      );
      const spawnLateralDistance = spawnSample.y
        .sub(0.5)
        .mul(FIELD_SIZE_IN_METERS);
      const spawnForwardOffset = forwardDirection.mul(spawnForwardDistance);
      const spawnLateralOffset = lateralDirection.mul(spawnLateralDistance);
      const spawnWorldPositionXZ = player.uPosition.xz
        .add(spawnForwardOffset)
        .add(spawnLateralOffset);
      const nextWorldPositionXZ = mix(
        movedWorldPositionXZ,
        spawnWorldPositionXZ,
        recycleFactor,
      ).toVar();

      const halfMapSize = realmConfig.HALF_MAP_SIZE;
      const distanceFromMapCenter = max(
        abs(nextWorldPositionXZ.x),
        abs(nextWorldPositionXZ.y),
      );
      const insideHeightmap = step(distanceFromMapCenter, halfMapSize);
      const clampedPositionXZ = nextWorldPositionXZ.clamp(
        -halfMapSize,
        halfMapSize,
      );
      const heightfield = texture(assets.resources.heightfield.texture);
      const terrainHeight = sampleTerrainHeight(clampedPositionXZ, heightfield);
      const surfaceHeight = max(terrainHeight, 0).mul(insideHeightmap).toVar();
      const cruiseHeightInMeters = mix(
        GROUND_CLEARANCE_IN_METERS,
        max(particleUniforms.uMaxHeightInMeters, GROUND_CLEARANCE_IN_METERS),
        hash(instanceIndex.add(22528)),
      );
      const targetHeight = surfaceHeight.add(cruiseHeightInMeters);
      const verticalVelocityInMetersPerSecond = flow.g
        .mul(2)
        .sub(1)
        .mul(uTurbulence);
      const verticalDisplacement =
        verticalVelocityInMetersPerSecond.mul(deltaSeconds);
      const movedHeight = worldPosition.y.add(verticalDisplacement);
      const heightFollowFactor = deltaSeconds.mul(1.5).min(1);
      const smoothedHeight = mix(movedHeight, targetHeight, heightFollowFactor);
      const minimumHeight = surfaceHeight.add(GROUND_CLEARANCE_IN_METERS);
      const nextHeight = mix(
        max(smoothedHeight, minimumHeight),
        targetHeight,
        recycleFactor,
      );
      const initialAgeInSeconds = lifetimeInSeconds.mul(
        hash(instanceIndex.add(14336)),
      );
      const respawnAgeInSeconds = initialAgeInSeconds.mul(uReset);
      const finalAgeInSeconds = mix(
        nextAgeInSeconds,
        respawnAgeInSeconds,
        recycleFactor,
      );

      state.assign(
        vec4(
          nextWorldPositionXZ.x,
          nextHeight,
          nextWorldPositionXZ.y,
          finalAgeInSeconds,
        ),
      );
    })().compute(COUNT),
  ];
}

const getLifetimeInSeconds = Fn(() =>
  mix(8, 16, hash(instanceIndex.add(20480))),
);

const getSpawnSample = Fn(() => {
  const groupIndex = floor(float(instanceIndex).div(16));
  const spawnSeed = floor(uGameTime).mul(COUNT);
  const groupSeed = groupIndex.add(spawnSeed);
  const individualSeed = float(instanceIndex).add(spawnSeed);
  const groupCenter = vec2(hash(groupSeed), hash(groupSeed.add(256)));
  const individualPosition = vec2(
    hash(individualSeed.add(24576)),
    hash(individualSeed.add(26624)),
  );
  const groupJitter = individualPosition.sub(0.5).mul(0.08);
  const groupedPosition = groupCenter.add(groupJitter).fract();
  const isUngrouped = step(0.85, hash(instanceIndex.add(28672)));
  return mix(groupedPosition, individualPosition, isUngrouped);
});

const debugWindParticles = (material: WindParticlesMaterial) => {
  const folder = debugPanel.world.addFolder({
    title: "Wind particles",
    expanded: false,
  });
  folder.addBinding(srgbColorTarget(material.uColor.value), "value", {
    label: "Color",
    view: "color",
    color: { type: "float" },
  });
  folder.addBinding(material.uMinSizeInMeters, "value", {
    label: "Min size (m)",
    min: 0.01,
    max: 0.2,
  });
  folder.addBinding(material.uMaxSizeInMeters, "value", {
    label: "Max size (m)",
    min: 0.02,
    max: 0.5,
  });
  folder.addBinding(particleUniforms.uSpeedInMetersPerSecond, "value", {
    label: "Speed (m/s)",
    min: 0,
    max: 40,
  });
  folder.addBinding(particleUniforms.uTurbulence, "value", {
    label: "Turbulence",
    min: 0,
    max: 8,
  });
  folder.addBinding(particleUniforms.uMaxHeightInMeters, "value", {
    label: "Max height (m)",
    min: GROUND_CLEARANCE_IN_METERS,
    max: 12,
  });
};
