import { MathUtils } from "three";
import {
  cameraPosition,
  float,
  Fn,
  If,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  texture,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { assets } from "../../../engine/assets/Assets";
import { debugPanel } from "../../../engine/debug/DebugPanel";
import { atmosphere } from "../../../engine/render/atmosphere/Atmosphere";

const HOLLOWS_TILE_IN_METERS = 29;
const HOLLOWS_MIP = float(3);
const CELL_DEPTH = 0.8;
const SHALLOW_NOISE = 0.3;
const DEEP_NOISE = 0.58;
const DEEPEST_WATER = 0.18;
const STONE_HEIGHT = 0.03;
const SLOPE_RUNOFF = 10;
const DAMP_RIM = 0.03;
const EDGE_SOFTNESS = 0.008;
const DARKENING = 0.6;
const SHALLOW_SPEED = 4;

const uniforms = {
  uSize: uniform(0.47),
  uReflectivity: uniform(0.6),
  uShallowFullness: uniform(0),
  uDeepFullness: uniform(0),
};

export class Puddles {
  constructor() {
    this.debug();
  }

  update(fullnessChange: number) {
    const { uShallowFullness, uDeepFullness } = uniforms;
    const shallowChange = fullnessChange * SHALLOW_SPEED;
    uShallowFullness.value = MathUtils.clamp(
      uShallowFullness.value + shallowChange,
      0,
      1,
    );
    uDeepFullness.value = MathUtils.clamp(
      uDeepFullness.value + fullnessChange,
      0,
      1,
    );
  }

  getDepth = Fn<
    [noise: Node<"vec4">, groundHeight: Node<"float">],
    Node<"float">
  >(([noise, groundHeight]) => {
    const hollowsUv = positionWorld.xz.div(HOLLOWS_TILE_IN_METERS);
    const hollows = texture(assets.resources.noise, hollowsUv);
    const softHollows = hollows.level(HOLLOWS_MIP).g;
    const deepShare = smoothstep(SHALLOW_NOISE, DEEP_NOISE, noise.g);
    const { uShallowFullness, uDeepFullness } = uniforms;
    const fullness = mix(uShallowFullness, uDeepFullness, deepShare);
    const risingLevel = mix(-DAMP_RIM, DEEPEST_WATER, fullness);
    const fullLevel = uniforms.uSize.sub(softHollows);
    const waterLevel = risingLevel.min(fullLevel);
    const stones = groundHeight.mul(STONE_HEIGHT);
    const steepness = float(1).sub(normalWorldGeometry.y);
    const bowl = noise.a.mul(CELL_DEPTH);
    const ground = bowl.add(stones).add(steepness.mul(SLOPE_RUNOFF));
    return waterLevel.sub(ground);
  });

  getDampness = Fn<[depth: Node<"float">], Node<"float">>(([depth]) =>
    smoothstep(-DAMP_RIM, 0, depth),
  );

  getWater = Fn<[depth: Node<"float">], Node<"vec4">>(([depth]) => {
    const water = vec4(0, 0, 0, 1).toVar();
    If(depth.greaterThan(0), () => {
      const toCamera = cameraPosition.sub(positionWorld).normalize().toVar();
      const mirrored = toCamera.mul(vec3(-1, 1, -1));
      const sky = atmosphere.sampleReflection(positionWorld, mirrored);
      const grazing = float(1).sub(toCamera.y).toVar();
      const grazingSquared = grazing.mul(grazing).toVar();
      const fresnel = grazingSquared.mul(grazingSquared).mul(grazing);
      const reflectivity = mix(uniforms.uReflectivity, 1, fresnel);
      const cover = smoothstep(0, EDGE_SOFTNESS, depth);
      const mirrorShare = reflectivity.mul(cover).toVar();
      const mirroredSky = sky.mul(mirrorShare);
      const deepness = depth.div(DEEPEST_WATER);
      const clearness = float(1).sub(deepness.mul(DARKENING));
      const groundShare = float(1).sub(mirrorShare).mul(clearness);
      water.assign(vec4(mirroredSky, groundShare));
    });
    return water;
  });

  private debug() {
    const folder = debugPanel.weather.addFolder({
      title: "Puddles",
      expanded: false,
    });
    folder.addBinding(uniforms.uSize, "value", {
      label: "Size",
      min: 0.3,
      max: 0.6,
      step: 0.005,
    });
    folder.addBinding(uniforms.uReflectivity, "value", {
      label: "Reflection",
      min: 0,
      max: 1,
      step: 0.01,
    });
  }
}
