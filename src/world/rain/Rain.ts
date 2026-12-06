import type { Assets } from "../../engine/assets/Assets";
import type { Wind } from "../Wind";
import type { DebugPanel } from "../../engine/debug/DebugPanel";
import {
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  MathUtils,
  Mesh,
  PlaneGeometry,
  Vector2,
} from "three";
import type { TextureNode } from "three/webgpu";
import { stage } from "../../engine/render/Stage";
import { weatherState } from "../../engine/environment/weatherState";

import { createRainUniforms, RainMaterial } from "./RainMaterial";

const DROP_COUNT = 4096;
const IMPACT_COUNT = 256;
const STRENGTH_RATE = 0.9;
const BEND_RATE = 1.5;
const RAIN_START_COVER = 0.75;
const RAIN_FULL_COVER = 1;

const approach = (value: number, target: number, step: number) =>
  value + MathUtils.clamp(target - value, -step, step);

type RainDependencies = {
  assets: Assets;
  wind: Wind;
  debugPanel: DebugPanel;
};

export class Rain {
  private settings = { intensity: 0 };
  private uniforms = createRainUniforms();
  private strength = 0;
  private drops: Mesh<InstancedBufferGeometry, RainMaterial>;
  private impacts: Mesh<InstancedBufferGeometry, RainMaterial>;
  private bendDirection = new Vector2(0, -1);
  private bendMagnitude = 0;

  private readonly wind: Wind;

  constructor(
    { assets, wind, debugPanel }: RainDependencies,
    sceneDepth: TextureNode,
    waterCoverage: TextureNode,
    waterHeight: number,
  ) {
    this.wind = wind;

    const plane = new PlaneGeometry(1, 1);
    const positions = new Float32Array(DROP_COUNT * 4);
    const lengths = new Float32Array(DROP_COUNT);
    let seed = 7213;
    for (let index = 0; index < DROP_COUNT; index++) {
      for (let lane = 0; lane < 4; lane++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        positions[index * 4 + lane] = seed / 4294967296;
      }
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lengths[index] = seed / 4294967296;
    }
    const positionSeeds = new InstancedBufferAttribute(positions, 4);
    const lengthSeeds = new InstancedBufferAttribute(lengths, 1);
    this.drops = this.createMesh(
      plane,
      positionSeeds,
      lengthSeeds,
      new RainMaterial(
        assets,
        this.uniforms,
        sceneDepth,
        waterCoverage,
        waterHeight,
        false,
      ),
    );
    this.impacts = this.createMesh(
      plane,
      positionSeeds,
      lengthSeeds,
      new RainMaterial(
        assets,
        this.uniforms,
        sceneDepth,
        waterCoverage,
        waterHeight,
        true,
      ),
    );
    this.drops.renderOrder = 1;
    stage.rainScene.add(this.impacts, this.drops);

    debugPanel.world
      .addFolder({ title: "Rain", expanded: false })
      .addBinding(this.settings, "intensity", {
        label: "Intensity",
        min: 0,
        max: 1,
        step: 0.01,
      });
  }

  get isVisible() {
    return this.drops.geometry.instanceCount > 0;
  }

  update(delta: number) {
    const { uElapsed } = this.uniforms;
    const overcastRain = MathUtils.smoothstep(
      weatherState.cloudCover,
      RAIN_START_COVER,
      RAIN_FULL_COVER,
    );
    const intensity = Math.max(this.settings.intensity, overcastRain);
    if (this.strength === 0 && intensity === 0) return;

    this.strength = approach(this.strength, intensity, delta * STRENGTH_RATE);
    this.drops.geometry.instanceCount = Math.round(this.strength * DROP_COUNT);
    this.impacts.geometry.instanceCount = Math.round(
      this.strength * IMPACT_COUNT,
    );
    if (!this.isVisible) {
      this.bendMagnitude = 0;
      return;
    }

    uElapsed.value += delta;
    this.updateBend(delta);
  }

  setWaterVisible(isVisible: boolean) {
    this.uniforms.uHasWater.value = isVisible;
  }

  private updateBend(delta: number) {
    const { uDirection, uIntensityDirectional } = this.wind;
    const direction = uDirection.value;
    if (this.bendMagnitude === 0) this.bendDirection.copy(direction);
    const isSameDirection = direction.dot(this.bendDirection) > 0.999;
    const target = isSameDirection ? uIntensityDirectional.value * 0.34 : 0;
    this.bendMagnitude = approach(
      this.bendMagnitude,
      target,
      delta * BEND_RATE,
    );
    this.uniforms.uBend.value
      .copy(this.bendDirection)
      .multiplyScalar(this.bendMagnitude);
  }

  private createMesh(
    plane: PlaneGeometry,
    positionSeeds: InstancedBufferAttribute,
    lengthSeeds: InstancedBufferAttribute,
    material: RainMaterial,
  ) {
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(plane.index);
    geometry.setAttribute("position", plane.attributes.position);
    geometry.setAttribute("uv", plane.attributes.uv);
    geometry.setAttribute("rainSeed", positionSeeds);
    geometry.setAttribute("rainLength", lengthSeeds);
    geometry.instanceCount = 0;
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    return mesh;
  }
}
