import {
  storage,
  float,
  Fn,
  hash,
  instanceIndex,
  mix,
  PI2,
  positionLocal,
  sin,
  step,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { createShadowOutputs } from "../../../engine/render/materials/shadowOutputs";
import {
  BufferAttribute,
  IndirectStorageBufferAttribute,
  InstancedBufferGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  Vector3,
} from "three/webgpu";

import { gameTime } from "../../../engine/loop/gameTime";
import {
  COUNT,
  FlowersCompute,
  flowerUniforms,
  getGrassScale,
  getNoise,
  getSpecies,
  getYOffset,
} from "./FlowersCompute";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";
import { assets } from "../../../engine/assets/Assets";
import { wind } from "../../Wind";
import { FlowersPetals } from "./FlowersPetals";
import { petalUniforms } from "./FlowersPetalsCompute";
import { ComputeTask } from "../../../engine/render/compute/ComputeTask";
import { computePass } from "../../../engine/render/compute/ComputePass";
import { stage } from "../../../engine/render/Stage";
import { srgbColorTarget } from "../../../engine/debug/tweakpaneColor";
import { debugPanel } from "../../../engine/debug/DebugPanel";

const FLOWER_INDICES = new Uint8Array([0, 2, 1, 0, 3, 2, 0, 4, 3, 0, 1, 4]);

export class Flowers {
  private readonly mesh: Mesh;
  private readonly computeTask: ComputeTask;
  private readonly petals: FlowersPetals;

  constructor() {
    this.petals = new FlowersPetals();

    const geometry = createFlowerGeometry();
    geometry.rotateX(-Math.PI / 2);
    geometry.instanceCount = COUNT;

    const indexCount = FLOWER_INDICES.length;
    const indirectDrawAttribute = new IndirectStorageBufferAttribute(
      new Uint32Array([indexCount, 0, 0, 0, 0]),
      1,
    );

    const atomicIndirectDrawArguments = storage(
      indirectDrawAttribute,
      "uint",
      indirectDrawAttribute.count,
    ).toAtomic();

    const atomicCounter = atomicIndirectDrawArguments.element(1);
    geometry.setIndirect(indirectDrawAttribute);

    const flowersCompute = new FlowersCompute(
      atomicCounter,
      this.petals.compute,
    );
    const material = new FlowersMaterial(flowersCompute);
    const mesh = new Mesh(geometry, material);

    this.mesh = mesh;
    stage.mainScene.add(this.mesh);
    this.computeTask = new ComputeTask({
      label: "Flowers",
      init: flowersCompute.computeInit,
      update: [
        flowersCompute.computeResetInstanceCount,
        flowersCompute.computeUpdate,
      ],
    });

    computePass.add(this.computeTask, {
      phase: "simulation",
      afterUpdate: this.finishUpdate,
    });

    this.debug();
  }

  update(delta: number, playerPosition: Vector3) {
    this.petals.update(delta, playerPosition);
    if (!this.computeTask.canUpdate) return;
    const dx = playerPosition.x - this.mesh.position.x;
    const dz = playerPosition.z - this.mesh.position.z;
    flowerUniforms.uPlayerDeltaXZ.value.set(dx, dz);
    flowerUniforms.uPlayerPosition.value.copy(playerPosition);
  }

  private finishUpdate = () => {
    this.mesh.position.copy(flowerUniforms.uPlayerPosition.value).setY(0);
  };

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Flowers",
      expanded: false,
    });
    const color = folder.addFolder({ title: "Color", expanded: false });
    const wind = folder.addFolder({ title: "Wind", expanded: false });
    const scale = folder.addFolder({ title: "Scale", expanded: false });

    color.addBinding(srgbColorTarget(flowerUniforms.uColor1.value), "value", {
      label: "Color 1",
      view: "color",
      color: { type: "float" },
    });
    color.addBinding(srgbColorTarget(flowerUniforms.uColor2.value), "value", {
      label: "Color 2",
      view: "color",
      color: { type: "float" },
    });
    color.addBinding(srgbColorTarget(flowerUniforms.uColor3.value), "value", {
      label: "Color 3",
      view: "color",
      color: { type: "float" },
    });
    color.addBinding(srgbColorTarget(flowerUniforms.uColor4.value), "value", {
      label: "Color 4",
      view: "color",
      color: { type: "float" },
    });
    color.addBinding(flowerUniforms.uBrightness, "value", {
      label: "Brightness",
      min: 0,
      max: 3,
      step: 0.01,
    });
    wind.addBinding(flowerUniforms.uWindAmbientStrength, "value", {
      label: "Ambient strength",
      min: 0,
      max: 0.5,
      step: 0.01,
    });
    wind.addBinding(flowerUniforms.uWindDirectionalStrength, "value", {
      label: "Directional strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
    wind.addBinding(flowerUniforms.uWindSwaySpeed, "value", {
      label: "Sway speed",
      min: 0,
      max: 3,
      step: 0.01,
    });
    wind.addBinding(flowerUniforms.uWindVerticalBobStrength, "value", {
      label: "Vertical bob strength",
      min: 0,
      max: 0.2,
      step: 0.005,
    });
    scale.addBinding(flowerUniforms.uMinScale, "value", {
      label: "Min scale",
      min: 0,
      max: 3,
      step: 0.001,
    });
    scale.addBinding(flowerUniforms.uMaxScale, "value", {
      label: "Max scale",
      min: 0,
      max: 3,
      step: 0.001,
    });

    const petals = folder.addFolder({
      title: "Petals",
      expanded: false,
    });
    petals.addBinding(petalUniforms.uPetalsPerFlower, "value", {
      label: "Petals per flower",
      min: 0,
      max: 5,
    });
    petals.addBinding(petalUniforms.uGustShedRate, "value", {
      label: "Gust shed rate",
      min: 0,
      max: 0.5,
      step: 0.005,
    });
    petals.addBinding(petalUniforms.uSize, "value", {
      label: "Size",
      min: 0.05,
      max: 1,
      step: 0.01,
    });
    petals.addBinding(petalUniforms.uGlint, "value", {
      label: "Glint",
      min: 0,
      max: 5,
    });
  }
}

class FlowersMaterial extends MeshBasicNodeMaterial {
  constructor(flowersCompute: FlowersCompute) {
    super();
    this.stencilWrite = false;
    this.forceSinglePass = true;
    this.transparent = false;

    const flowerIndex = flowersCompute.data2.element(instanceIndex);
    const gust = flowersCompute.data3.element(instanceIndex);
    const data = flowersCompute.data1.element(flowerIndex);
    const rand2 = hash(flowerIndex.add(33.87));
    this.positionNode = getFlowerLocalPosition(
      data,
      flowerIndex,
      positionLocal,
      gust,
      flowersCompute.heightRange,
      wind.uDirection,
      wind.uIntensityDirectional,
    );

    const flower = texture(assets.resources.edelweiss, uv());
    const species = getSpecies(data);
    const speciesColor = mix(
      mix(
        mix(flowerUniforms.uColor1, flowerUniforms.uColor2, step(0.5, species)),
        flowerUniforms.uColor3,
        step(1.5, species),
      ),
      flowerUniforms.uColor4,
      step(2.5, species),
    );
    const tint = speciesColor.mul(mix(0.85, 1.05, rand2));
    const flowerColor = tint.mul(flower.rgb).mul(flowerUniforms.uBrightness);
    const { ambient, directSun } = atmosphere.sampleLightingResponse(0.5, 0.65);
    const sunlight = flowerColor.mul(directSun);
    this.colorNode = flowerColor.mul(ambient).add(sunlight);
    this.mrtNode = createShadowOutputs(sunlight, {
      softShadow: float(1),
    });

    this.opacityNode = flower.a;
    this.alphaTest = 0.15;
    this.alphaToCoverage = true;
  }
}

const getFlowerLocalPosition = Fn<
  [
    data: Node<"vec4">,
    flowerIndex: Node<"uint">,
    sourcePosition: Node<"vec3">,
    gust: Node<"float">,
    heightRange: Node<"vec2">,
    windDirection: Node<"vec2">,
    windEvent: Node<"float">,
  ],
  Node<"vec3">
>(
  ([
    data,
    flowerIndex,
    sourcePosition,
    gust,
    heightRange,
    windDirection,
    windEvent,
  ]) => {
    const grassScale = getGrassScale(data);
    const noise = getNoise(data);
    const x = data.x;
    const y = getYOffset(data, heightRange);
    const z = data.y;
    const rand1 = hash(flowerIndex.add(9234));
    const rand2 = hash(flowerIndex.add(33.87));
    const rand3 = hash(float(flowerIndex).add(noise.r.mul(97.13)));
    const scale = rand1
      .remap(0, 1, flowerUniforms.uMinScale, flowerUniforms.uMaxScale)
      .mul(grassScale);
    const timer = gameTime.mul(flowerUniforms.uWindSwaySpeed);
    const directionalWave = gust;
    const noiseResponse = mix(0.55, 1.15, noise.g);
    const randomResponse = mix(0.72, 1.05, rand1);
    const responseVariation = noiseResponse.mul(randomResponse);
    const ambientPhase = timer.add(rand1.mul(100)).add(noise.b.mul(12));
    const ambientVariation = mix(0.45, 1, noise.a);
    const ambientSway = flowerUniforms.uWindAmbientStrength
      .mul(ambientVariation)
      .mul(grassScale);
    const directionalSway = flowerUniforms.uWindDirectionalStrength
      .mul(windEvent)
      .mul(directionalWave)
      .mul(responseVariation)
      .mul(grassScale);
    const sideDirection = vec2(windDirection.y.negate(), windDirection.x);
    const sideVariation = mix(0.12, 0.42, rand2);
    const sideSway = sin(ambientPhase.mul(1.35))
      .mul(ambientSway)
      .mul(sideVariation);
    const windLean = windDirection.mul(directionalSway);
    const forwardSway = sin(ambientPhase).mul(ambientSway);
    const ambientLean = windDirection
      .mul(forwardSway)
      .add(sideDirection.mul(sideSway));
    const bobPhase = ambientPhase.mul(1.7).add(rand3.mul(PI2));
    const bobStrength = flowerUniforms.uWindVerticalBobStrength.mul(grassScale);
    const verticalBob = rand2.mul(0.28).add(sin(bobPhase).mul(bobStrength));
    const lean = ambientLean.add(windLean);
    const swayOffset = vec3(lean.x, verticalBob, lean.y);
    const baseHeight = rand1
      .add(rand2)
      .add(0.25)
      .clamp()
      .mul(mix(0.65, 1, rand2))
      .mul(grassScale);
    const flowerBase = vec3(x, y.add(baseHeight), z);
    return sourcePosition.mul(scale).add(flowerBase).add(swayOffset);
  },
);

const createFlowerGeometry = () => {
  const geometry = new InstancedBufferGeometry();

  const halfWidth = 0.5;
  const halfHeight = 0.5;

  const topLeftDepth = 0.15;
  const topRightDepth = 0.22;
  const bottomRightDepth = 0.35;
  const bottomLeftDepth = 0.27;

  const positions = new Float32Array([
    0,
    0,
    0,

    -halfWidth,
    halfHeight,
    -topLeftDepth,
    halfWidth,
    halfHeight,
    -topRightDepth,
    halfWidth,
    -halfHeight,
    -bottomRightDepth,
    -halfWidth,
    -halfHeight,
    -bottomLeftDepth,
  ]);

  const uvs = new Float32Array([
    0.5, 0.5,

    0, 1, 1, 1, 1, 0, 0, 0,
  ]);

  geometry.setAttribute("position", new BufferAttribute(positions, 3));
  geometry.setAttribute("uv", new BufferAttribute(uvs, 2));
  geometry.setIndex(new BufferAttribute(FLOWER_INDICES, 1));

  return geometry;
};
