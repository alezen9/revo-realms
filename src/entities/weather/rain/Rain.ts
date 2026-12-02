import { MathUtils, Mesh, Vector2, type Vector3 } from "three";
import {
  InstancedBufferGeometry,
  PlaneGeometry,
  type MeshBasicNodeMaterial,
} from "three/webgpu";
import {
  assets,
  environment,
  graphics,
  pipelineWarmup,
  stage,
} from "../../../systems";
import type { ComputeTask } from "../../../systems/rendering/ComputeTask";
import { config, rainSettings, uniforms } from "./rainConfig";
import { RainCompute } from "./RainCompute";
import { debugRain } from "./rainDebug";
import { RainMaterial } from "./RainMaterial";
import { RainSplashMaterial } from "./RainSplashMaterial";

const {
  POOL_SIZE,
  HEAVY_RATE_IN_MILLIMETERS_PER_HOUR,
  BEND_RESPONSE_PER_SECOND,
  LIGHT_RAIN_STRETCH,
  HEAVY_RAIN_STRETCH,
  TOP_ABOVE_TERRAIN,
  INDIRECT_ARGS_STRIDE,
  STREAK_DRAW,
  SPLASH_DRAW,
  SPLASH_SEGMENTS,
} = config;
const UINT32_BYTE_SIZE = Uint32Array.BYTES_PER_ELEMENT;
const QUAD_INDEX_COUNT = 6;
const BEND_DIRECTION_CHANGE_COSINE = Math.cos(Math.PI / 4);
const BEND_STRAIGHT_THRESHOLD = 0.01;

export class Rain {
  private compute = new RainCompute();
  private computeTask: ComputeTask;
  private streakMesh: Mesh;
  private splashMesh: Mesh;
  private targetBend = new Vector2();
  private bendDirection = new Vector2();
  private isStraightening = false;

  constructor() {
    this.computeTask = graphics.createComputeTask({
      label: "Rain",
      update: [this.compute.computeReset, this.compute.computeUpdate],
    });
    const { min, max } = assets.resources.heightmap.userData;
    uniforms.uColumnTop.value = max + TOP_ABOVE_TERRAIN;
    uniforms.uColumnBottom.value = min;
    const streakQuad = new PlaneGeometry(1, 1);
    const streakMaterial = new RainMaterial(this.compute);
    this.streakMesh = this.createMesh(streakQuad, streakMaterial, STREAK_DRAW);
    const splashGrid = new PlaneGeometry(
      1,
      1,
      SPLASH_SEGMENTS,
      SPLASH_SEGMENTS,
    );
    const splashMaterial = new RainSplashMaterial(this.compute);
    this.splashMesh = this.createMesh(splashGrid, splashMaterial, SPLASH_DRAW);
    stage.precipitationScene.add(this.streakMesh, this.splashMesh);
    this.registerPrewarmTask();
    debugRain();
  }

  private createMesh(
    shape: PlaneGeometry,
    material: MeshBasicNodeMaterial,
    draw: number,
  ) {
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(shape.index);
    const shapePositions = shape.getAttribute("position");
    const shapeUvs = shape.getAttribute("uv");
    geometry.setAttribute("position", shapePositions);
    geometry.setAttribute("uv", shapeUvs);
    geometry.instanceCount = POOL_SIZE;
    const { indirectDrawAttribute } = this.compute;
    const drawStart = draw * INDIRECT_ARGS_STRIDE;
    const { widthSegments, heightSegments } = shape.parameters;
    const indexCount = widthSegments * heightSegments * QUAD_INDEX_COUNT;
    indirectDrawAttribute.array[drawStart] = indexCount;
    const indirectOffset = drawStart * UINT32_BYTE_SIZE;
    geometry.setIndirect(indirectDrawAttribute, indirectOffset);
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.visible = false;
    return mesh;
  }

  private registerPrewarmTask() {
    pipelineWarmup.registerTask({
      prepare: async () => {
        this.streakMesh.visible = true;
        this.splashMesh.visible = true;
        const { computeReset, computeUpdate } = this.compute;
        await graphics.renderer.compileComputeAsync(computeReset);
        await graphics.renderer.compileComputeAsync(computeUpdate);
        graphics.surfaceHeight.request();
      },
      restore: () => {
        this.streakMesh.visible = false;
        this.splashMesh.visible = false;
      },
    });
  }

  update(
    delta: number,
    isRaining: boolean,
    shownShare: number,
    playerPosition: Vector3,
  ) {
    this.streakMesh.visible = isRaining;
    this.splashMesh.visible = isRaining;
    if (!isRaining) return false;

    const rateShare =
      environment.precipitationRate / HEAVY_RATE_IN_MILLIMETERS_PER_HOUR;
    const heavyShare = Math.min(rateShare, 1);
    uniforms.uActiveShare.value = heavyShare * shownShare;
    uniforms.uStretch.value = MathUtils.lerp(
      LIGHT_RAIN_STRETCH,
      HEAVY_RAIN_STRETCH,
      heavyShare,
    );
    uniforms.uPlayerPosition.value.copy(playerPosition);

    const { targetBend } = this;
    targetBend
      .copy(environment.uWindVelocity.value)
      .multiplyScalar(rainSettings.bendRatio);
    const bendBlend = 1 - Math.exp(-BEND_RESPONSE_PER_SECOND * delta);
    const bend = uniforms.uBend.value;
    if (targetBend.lengthSq() > 0) {
      const directionDot =
        this.bendDirection.dot(targetBend) / targetBend.length();
      if (this.bendDirection.lengthSq() === 0) {
        this.bendDirection.copy(targetBend).normalize();
      } else if (directionDot < BEND_DIRECTION_CHANGE_COSINE) {
        this.isStraightening = true;
      }
    }
    if (this.isStraightening) {
      bend.multiplyScalar(1 - bendBlend);
      if (bend.lengthSq() < BEND_STRAIGHT_THRESHOLD ** 2) {
        bend.set(0, 0);
        this.bendDirection.copy(targetBend).normalize();
        this.isStraightening = false;
      }
    } else {
      bend.lerp(targetBend, bendBlend);
    }
    this.computeTask.request();
    return true;
  }
}
