import {
  abs,
  cos,
  float,
  floor,
  Fn,
  hash,
  instanceIndex,
  instancedArray,
  max,
  mix,
  PI2,
  positionGeometry,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uniformArray,
  uv,
  varying,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  BufferAttribute,
  Color,
  DoubleSide,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  type StorageBufferNode,
} from "three/webgpu";
import { assets } from "../../engine/assets/Assets";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { srgbColorTarget } from "../../engine/debug/tweakpaneColor";
import { TOOLING_FLAGS } from "../../engine/debug/toolingFlags";
import { gameDeltaTime, gameTime } from "../../engine/loop/gameTime";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { computePass } from "../../engine/render/compute/ComputePass";
import { ComputeTask } from "../../engine/render/compute/ComputeTask";
import { createShadowOutputs } from "../../engine/render/materials/shadowOutputs";
import { stage } from "../../engine/render/Stage";
import { player } from "../player/Player";
import { realmConfig } from "../realmConfig";
import { sampleTerrainHeight } from "../terrain/heightfield";

const COUNT = 50;
const AREA_SIZE = 128;

const butterflyUniforms = {
  uSpeed: uniform(3.13),
  uFlapFrequency: uniform(2),
  uMinHeight: uniform(0.8),
  uMaxHeight: uniform(3),
  uFleeRadius: uniform(5),
};

export class Butterflies {
  constructor() {
    const compute = new ButterflyComputeTask();
    computePass.add(compute, { phase: "simulation" });

    const geometry = new ButterflyGeometry();
    const material = new ButterflyMaterial(compute);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    stage.mainScene.add(mesh);

    if (TOOLING_FLAGS.debug) debugButterflies(material);
  }
}

class ButterflyGeometry extends InstancedBufferGeometry {
  constructor() {
    super();

    //          1 (+z)
    //         /|\
    //        / |  \
    //       0  |  3 (+x)
    //        \  | /
    //          \|/
    //          2 (-z)
    const positions = new Float32Array([-1, 0, 0, 0, 0, 1, 0, 0, -1, 1, 0, 0]);
    const uvs = new Float32Array([0, 1, 1, 1, 0, 0, 1, 0]);
    const indices = new Uint16Array([0, 1, 2, 2, 1, 3]);

    this.setAttribute("position", new BufferAttribute(positions, 3));
    this.setAttribute("uv", new BufferAttribute(uvs, 2));
    this.setIndex(new BufferAttribute(indices, 1));
    this.instanceCount = COUNT;
  }
}

class ButterflyMaterial extends MeshBasicNodeMaterial {
  readonly uMinSize = uniform(0.25);
  readonly uMaxSize = uniform(0.4);
  readonly uDiffuseScale = uniform(3.5);
  readonly palette = [
    new Color(0.91, 0.65, 0.29).convertSRGBToLinear(),
    new Color(0.46, 0.7, 0.91).convertSRGBToLinear(),
    new Color(0.95, 0.9, 0.72).convertSRGBToLinear(),
    new Color(0.78, 0.6, 0.87).convertSRGBToLinear(),
  ];
  readonly uPalette = uniformArray(this.palette, "color" as const);

  constructor(private readonly compute: ButterflyComputeTask) {
    super();
    this.side = DoubleSide;
    this.forceSinglePass = true;

    const diffuseUv = vec2(uv().x, float(1).sub(uv().y));
    const diffuse = texture(assets.resources.butterflyDiffuseBase, diffuseUv);
    const colorSeed = hash(instanceIndex.add(320));
    const paletteIndex = colorSeed.mul(this.palette.length).floor().toUint();
    const tint = varying(this.uPalette.element(paletteIndex).rgb);
    const butterflyColor = tint.mul(diffuse.r).mul(this.uDiffuseScale);
    const sunlight = butterflyColor.mul(atmosphere.sunRadiance.rgb).mul(0.65);

    this.positionNode = this.getVertexPosition();

    this.colorNode = butterflyColor
      .mul(atmosphere.uMeanIrradiance.rgb)
      .add(sunlight);

    this.mrtNode = createShadowOutputs(sunlight);

    this.opacityNode = diffuse.a;

    this.alphaTest = 0.35;
    this.alphaToCoverage = true;
  }

  private getVertexPosition = Fn(() => {
    const state = this.compute.data.element(instanceIndex);
    const worldPosition = state.xyz;
    const yawInRadians = state.w;

    const forwardDirection = vec3(sin(yawInRadians), 0, cos(yawInRadians));
    const rightDirection = vec3(
      forwardDirection.z,
      0,
      forwardDirection.x.negate(),
    );
    const size = mix(
      this.uMinSize,
      this.uMaxSize,
      hash(instanceIndex.add(160)),
    );

    const offsetFromPlayerXZ = worldPosition.xz.sub(player.uPosition.xz);
    const distanceToPlayerSquared = offsetFromPlayerXZ.dot(offsetFromPlayerXZ);
    const fearFactor = getFearFactor(distanceToPlayerSquared);
    const flightCycle = getFlightCycle(fearFactor).toVar();
    const wingStrokePosition = flightCycle.x;
    const glideAmount = flightCycle.y;

    const flappingAngleInRadians = mix(-0.4, 1.1, wingStrokePosition).add(
      fearFactor.mul(0.25),
    );
    const wingAngleInRadians = mix(flappingAngleInRadians, 0.25, glideAmount);
    const wingOffsetX = positionGeometry.x.mul(cos(wingAngleInRadians));
    const wingOffsetY = abs(positionGeometry.x).mul(sin(wingAngleInRadians));

    const bodyOffset = forwardDirection.mul(positionGeometry.z);
    const wingOffset = rightDirection
      .mul(wingOffsetX)
      .add(vec3(0, wingOffsetY, 0));
    const vertexOffset = bodyOffset.add(wingOffset).mul(size);
    return worldPosition.add(vertexOffset);
  });
}

class ButterflyComputeTask extends ComputeTask {
  // x -> worldX
  // y -> worldY
  // z -> worldZ
  // w -> yawInRadians
  readonly data;

  constructor() {
    const data = instancedArray(COUNT, "vec4");
    const init = ButterflyComputeTask.createInit(data);
    const update = ButterflyComputeTask.createUpdate(data);
    super({ label: "Butterflies", init, update });

    this.data = data;
  }

  private static createInit = (data: StorageBufferNode<"vec4">) =>
    Fn(() => {
      const { uMinHeight, uMaxHeight } = butterflyUniforms;
      const offsetX = hash(instanceIndex);
      const offsetZ = hash(instanceIndex.add(640));
      const offset = vec2(offsetX, offsetZ).sub(0.5).mul(AREA_SIZE);
      const positionXZ = player.uPosition.xz.add(offset).toVar();
      const cruiseHeight = mix(
        uMinHeight,
        uMaxHeight,
        hash(instanceIndex.add(800)),
      );
      const height = sampleFlightSurfaceHeight(positionXZ).add(cruiseHeight);
      const yawInRadians = hash(instanceIndex.add(960)).mul(PI2);
      const state = vec4(positionXZ.x, height, positionXZ.y, yawInRadians);
      data.element(instanceIndex).assign(state);
    })().compute(COUNT);

  private static createUpdate = (data: StorageBufferNode<"vec4">) =>
    Fn(() => {
      const { uSpeed, uMinHeight, uMaxHeight } = butterflyUniforms;
      const state = data.element(instanceIndex);
      const worldPosition = state.xyz.toVar();
      const yawInRadians = state.w;
      const delta = gameDeltaTime.clamp(0, 0.1);

      const offsetFromPlayerXZ = worldPosition.xz
        .sub(player.uPosition.xz)
        .toVar();
      const distanceToPlayerSquared = offsetFromPlayerXZ
        .dot(offsetFromPlayerXZ)
        .toVar();
      const fearFactor = getFearFactor(distanceToPlayerSquared).toVar();

      const wanderSeed = hash(instanceIndex.add(1120)).toVar();
      const wanderTime = gameTime.mul(mix(0.6, 1.3, wanderSeed)).toVar();
      const wanderPrimary = sin(wanderTime.add(wanderSeed.mul(PI2)));
      const wanderSecondary = sin(wanderTime.mul(2.3).add(wanderSeed.mul(13)));
      const wander = wanderPrimary.add(wanderSecondary.mul(0.5));

      const rightDirection = vec2(
        cos(yawInRadians),
        sin(yawInRadians).negate(),
      );
      const inverseDistance = distanceToPlayerSquared.max(0.0001).inverseSqrt();
      const awayDirection = offsetFromPlayerXZ.mul(inverseDistance);
      const wanderYawRate = wander.mul(mix(1.6, 0.5, fearFactor));
      const fleeYawRate = awayDirection
        .dot(rightDirection)
        .mul(fearFactor)
        .mul(5);
      const yawRateInRadiansPerSecond = wanderYawRate.add(fleeYawRate);
      const nextYawInRadians = yawInRadians
        .add(yawRateInRadiansPerSecond.mul(delta))
        .add(PI2)
        .mod(PI2)
        .toVar();
      const forwardDirection = vec2(
        sin(nextYawInRadians),
        cos(nextYawInRadians),
      );

      const flightCycle = getFlightCycle(fearFactor).toVar();
      const wingStrokePosition = flightCycle.x;
      const glideAmount = flightCycle.y;
      const flapActivity = float(1).sub(glideAmount).toVar();
      const wingLoweringFactor = float(1)
        .sub(wingStrokePosition)
        .mul(flapActivity)
        .toVar();
      const speedScale = mix(0.75, 1.25, hash(instanceIndex.add(1280)));
      const propulsionScale = float(0.75)
        .add(flapActivity.mul(0.25))
        .add(wingLoweringFactor.mul(0.2));
      const fleeSpeedScale = float(1).add(fearFactor.mul(0.65));
      const speed = uSpeed
        .mul(speedScale)
        .mul(propulsionScale)
        .mul(fleeSpeedScale);
      const nextPositionXZ = worldPosition.xz.add(
        forwardDirection.mul(speed).mul(delta),
      );

      const relativePosition = nextPositionXZ.sub(player.uPosition.xz).toVar();
      const tile = floor(relativePosition.add(AREA_SIZE / 2).div(AREA_SIZE));
      const wrappedOffset = relativePosition.sub(tile.mul(AREA_SIZE));
      const worldPositionXZ = player.uPosition.xz.add(wrappedOffset).toVar();

      const surfaceHeight = sampleFlightSurfaceHeight(worldPositionXZ).toVar();
      const cruiseHeight = mix(
        uMinHeight,
        uMaxHeight,
        hash(instanceIndex.add(800)),
      );
      const driftPhase = gameTime.mul(0.7).add(wanderSeed.mul(PI2));
      const verticalDrift = sin(driftPhase).mul(0.25);
      const flapHeightOffset = wingLoweringFactor.mul(0.2);
      const fleeRise = fearFactor.mul(1.5);
      const targetHeight = surfaceHeight
        .add(cruiseHeight)
        .add(verticalDrift)
        .add(flapHeightOffset)
        .add(fleeRise);
      const heightBlend = delta.mul(5).min(1);
      const smoothHeight = mix(worldPosition.y, targetHeight, heightBlend);
      const height = max(surfaceHeight.add(uMinHeight), smoothHeight);

      state.assign(
        vec4(worldPositionXZ.x, height, worldPositionXZ.y, nextYawInRadians),
      );
    })().compute(COUNT);
}

const getFearFactor = Fn<
  [distanceToPlayerSquared: Node<"float">],
  Node<"float">
>(([distanceToPlayerSquared]) => {
  const { uFleeRadius } = butterflyUniforms;
  const radiusSquared = uFleeRadius.mul(uFleeRadius);
  return float(1).sub(smoothstep(0, radiusSquared, distanceToPlayerSquared));
});

const getFlightCycle = Fn<[fearFactor: Node<"float">], Node<"vec2">>(
  ([fearFactor]) => {
    const { uFlapFrequency } = butterflyUniforms;
    const frequencyScale = mix(0.8, 1.2, hash(instanceIndex.add(1440)));
    const phaseOffset = hash(instanceIndex.add(1600)).mul(5);
    const flapPhase = gameTime
      .mul(uFlapFrequency)
      .mul(frequencyScale)
      .add(phaseOffset)
      .toVar();
    const cyclePhase = flapPhase.mod(5).toVar();
    const glideIn = smoothstep(3, 3.5, cyclePhase);
    const glideOut = float(1).sub(smoothstep(4.5, 5, cyclePhase));
    const glideAmount = glideIn.mul(glideOut).mul(float(1).sub(fearFactor));
    const wingStrokePosition = cos(flapPhase.mul(PI2)).mul(0.5).add(0.5);
    return vec2(wingStrokePosition, glideAmount);
  },
);

const sampleFlightSurfaceHeight = Fn<[positionXZ: Node<"vec2">], Node<"float">>(
  ([positionXZ]) => {
    const halfSize = realmConfig.HALF_MAP_SIZE;
    const insideHeightmap = step(
      max(abs(positionXZ.x), abs(positionXZ.y)),
      halfSize,
    );
    const clampedPosition = positionXZ.clamp(-halfSize, halfSize);
    const heightfield = texture(assets.resources.heightfield.texture);
    const terrainHeight = sampleTerrainHeight(clampedPosition, heightfield);
    return max(terrainHeight, 0).mul(insideHeightmap);
  },
);

const debugButterflies = (material: ButterflyMaterial) => {
  const folder = debugPanel.world.addFolder({
    title: "Butterflies",
    expanded: false,
  });
  const { uSpeed, uFlapFrequency, uMinHeight, uMaxHeight, uFleeRadius } =
    butterflyUniforms;

  folder
    .addBinding(material, "wireframe", { label: "Wireframe" })
    .on("change", ({ value }) => {
      material.alphaTest = value ? 0 : 0.35;
      material.alphaToCoverage = !value;
      material.needsUpdate = true;
    });

  folder.addBinding(material.uMinSize, "value", {
    label: "Min size",
    min: 0.1,
    max: 1,
  });
  folder.addBinding(material.uMaxSize, "value", {
    label: "Max size",
    min: 0.1,
    max: 1,
  });
  folder.addBinding(material.uDiffuseScale, "value", {
    label: "Diffuse scale",
    min: 0,
    max: 10,
  });
  material.palette.forEach((color, index) => {
    folder.addBinding(srgbColorTarget(color), "value", {
      label: `Color ${index + 1}`,
      view: "color",
      color: { type: "float" },
    });
  });
  folder.addBinding(uSpeed, "value", {
    label: "Speed",
    min: 0,
    max: 6,
  });
  folder.addBinding(uFlapFrequency, "value", {
    label: "Flap frequency",
    min: 0.5,
    max: 5,
  });
  folder.addBinding(uMinHeight, "value", {
    label: "Min height",
    min: 0.5,
    max: 5,
  });
  folder.addBinding(uMaxHeight, "value", {
    label: "Max height",
    min: 0.5,
    max: 8,
  });
  folder.addBinding(uFleeRadius, "value", {
    label: "Flee radius",
    min: 0.5,
    max: 10,
  });
};
