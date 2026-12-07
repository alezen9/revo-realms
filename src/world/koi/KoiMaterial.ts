import type { Atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { Vector3, type Texture } from "three";
import {
  float,
  instanceIndex,
  positionGeometry,
  positionLocal,
  sin,
  texture,
  uniformArray,
  uv,
} from "three/tsl";
import { RevoLambertMaterial } from "../../engine/render/materials/RevoLambertMaterial";
import { config, uniforms } from "./koiConfig";

const { FISH_COUNT, COLORING_COUNT, CRUISE_SWING, BODY_WAVE } = config;

export class KoiMaterial extends RevoLambertMaterial {
  readonly swimPhases: number[] = new Array(FISH_COUNT).fill(0);
  readonly swings: number[] = new Array(FISH_COUNT).fill(CRUISE_SWING);
  readonly curvatures: number[] = new Array(FISH_COUNT).fill(0);
  readonly sides: Vector3[] = [];

  constructor(
    atmosphere: Atmosphere,
    coloring: Texture,
    headZ: number,
    bodyLength: number,
  ) {
    super(atmosphere);
    for (let index = 0; index < FISH_COUNT; index++)
      this.sides.push(new Vector3());
    const coloringLayer = instanceIndex.mod(COLORING_COUNT);
    const diffuse = texture(coloring, uv()).depth(coloringLayer);
    this.colorNode = diffuse.rgb.mul(uniforms.uDiffuseScale);

    const swimPhase = uniformArray<"float">(this.swimPhases, "float").element(
      instanceIndex,
    );
    const swingAmount = uniformArray<"float">(this.swings, "float").element(
      instanceIndex,
    );
    const curvature = uniformArray<"float">(this.curvatures, "float").element(
      instanceIndex,
    );
    const side = uniformArray<"vec3">(this.sides, "vec3").element(
      instanceIndex,
    );

    // three applies the instance matrix before positionNode, so the body wave
    // reads the model position and bends along the fish's own scaled side axis
    const tailward = float(headZ).sub(positionGeometry.z).div(bodyLength);
    const swing = sin(swimPhase.sub(tailward.mul(BODY_WAVE)))
      .mul(tailward.mul(tailward))
      .mul(swingAmount);
    const bend = positionGeometry.z
      .mul(positionGeometry.z)
      .mul(curvature)
      .mul(0.5);
    const sideOffset = side.mul(swing.add(bend));
    this.positionNode = positionLocal.add(sideOffset);
  }
}
