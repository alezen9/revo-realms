import type { Assets } from "../../../assets/Assets";
import type { Graphics } from "../../../rendering/Graphics";
import type { Wind } from "../../Wind";
import {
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
import { createShadowOutputs } from "../../../rendering/materials/shadowOutputs";
import { MeshBasicNodeMaterial, type Node } from "three/webgpu";

import { gameTime } from "../../../app/gameTime";
import { uniforms } from "./flowersConfig";
import {
  type FlowersCompute,
  getGrassScale,
  getNoise,
  getSpecies,
  getYOffset,
} from "./FlowersCompute";

export class FlowersMaterial extends MeshBasicNodeMaterial {
  constructor(
    assets: Assets,
    graphics: Graphics,
    wind: Wind,
    flowersCompute: FlowersCompute,
  ) {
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
        mix(uniforms.uColor1, uniforms.uColor2, step(0.5, species)),
        uniforms.uColor3,
        step(1.5, species),
      ),
      uniforms.uColor4,
      step(2.5, species),
    );
    const tint = speciesColor.mul(mix(0.85, 1.05, rand2));
    const flowerColor = tint.mul(flower.rgb).mul(uniforms.uBrightness);
    const { atmosphere } = graphics;
    const { ambient, directSun } = atmosphere.sampleLightingResponse(0.5, 0.65);
    const sunlight = flowerColor.mul(directSun);
    this.colorNode = flowerColor.mul(ambient).add(sunlight);
    this.mrtNode = createShadowOutputs(sunlight, {
      fogTransmittance: atmosphere.fogTransmittance,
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
      .remap(0, 1, uniforms.uMinScale, uniforms.uMaxScale)
      .mul(grassScale);
    const timer = gameTime.mul(uniforms.uWindSwaySpeed);
    const directionalWave = gust;
    const noiseResponse = mix(0.55, 1.15, noise.g);
    const randomResponse = mix(0.72, 1.05, rand1);
    const responseVariation = noiseResponse.mul(randomResponse);
    const ambientPhase = timer.add(rand1.mul(100)).add(noise.b.mul(12));
    const ambientVariation = mix(0.45, 1, noise.a);
    const ambientSway = uniforms.uWindAmbientStrength
      .mul(ambientVariation)
      .mul(grassScale);
    const directionalSway = uniforms.uWindDirectionalStrength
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
    const bobStrength = uniforms.uWindVerticalBobStrength.mul(grassScale);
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
