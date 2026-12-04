import { Vector2, type Texture } from "three";
import {
  float,
  Fn,
  If,
  mix,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import type { Node } from "three/webgpu";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";

const CLOUD_HEIGHT = 170;
const CURVATURE = 1 / 20000;
const COVERAGE_SCALE = 1 / 265;
const DETAIL_SCALE = 1 / 100;
const MACRO_SCALE = 1 / 920;
const MACRO_ANGLE = (31 * Math.PI) / 180;
const MACRO_COS = Math.cos(MACRO_ANGLE);
const MACRO_SIN = Math.sin(MACRO_ANGLE);
const MACRO_LOD_OFFSET = Math.log2(MACRO_SCALE / COVERAGE_SCALE);
const WIND_Z_RATIO = 0.31;

export class CloudLayer {
  readonly parameters = { coverage: 0.43, speed: 4 };
  private readonly coverage = uniform(this.parameters.coverage);
  private readonly drift = uniform(new Vector2());
  private readonly detailDrift = uniform(new Vector2(0.13, 0.29));
  private readonly macroDrift = uniform(new Vector2());
  private readonly noise;

  constructor(noiseAtlas: Texture, debugPanel?: DebugPanel) {
    this.noise = texture(noiseAtlas);
    if (!debugPanel) return;
    const folder = debugPanel.atmosphere.addFolder({
      title: "Clouds",
      expanded: false,
    });
    folder.addBinding(this.parameters, "coverage", {
      label: "Cloud cover",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(this.parameters, "speed", {
      label: "Cloud speed",
      min: 0,
      max: 12,
      step: 0.1,
    });
  }

  update(delta: number) {
    const { coverage, speed } = this.parameters;
    this.coverage.value = coverage;
    const windX = speed * delta;
    const windZ = windX * WIND_Z_RATIO;
    const drift = this.drift.value;
    const detail = this.detailDrift.value;
    const macro = this.macroDrift.value;
    drift.set(
      (drift.x + windX * COVERAGE_SCALE) % 1,
      (drift.y + windZ * COVERAGE_SCALE) % 1,
    );
    detail.set(
      (detail.x + windX * DETAIL_SCALE) % 1,
      (detail.y + windZ * DETAIL_SCALE) % 1,
    );
    macro.set(
      (macro.x + (windX * MACRO_COS - windZ * MACRO_SIN) * MACRO_SCALE) % 1,
      (macro.y + (windX * MACRO_SIN + windZ * MACRO_COS) * MACRO_SCALE) % 1,
    );
  }

  private layerDistance = Fn<
    [origin: Node<"vec3">, direction: Node<"vec3">],
    Node<"float">
  >(([origin, direction]) => {
    const height = float(CLOUD_HEIGHT).sub(origin.y).max(0);
    const offset = origin.xz;
    const horizontal = direction.xz;
    const elevation = direction.y.add(
      offset.dot(horizontal).mul(2 * CURVATURE),
    );
    const curve = horizontal.dot(horizontal).mul(CURVATURE);
    const difference = height.sub(offset.dot(offset).mul(CURVATURE)).max(0);
    const discriminant = elevation
      .mul(elevation)
      .add(curve.mul(difference).mul(4));
    return difference.mul(2).div(discriminant.sqrt().add(elevation).max(1e-4));
  });

  private broadDensity = Fn<
    [position: Node<"vec2">, lod: Node<"float">],
    Node<"vec3">
  >(([position, lod]) => {
    const rotated = vec2(
      position.x.mul(MACRO_COS).sub(position.y.mul(MACRO_SIN)),
      position.x.mul(MACRO_SIN).add(position.y.mul(MACRO_COS)),
    );
    const macroUv = rotated.mul(MACRO_SCALE).sub(this.macroDrift);
    const variation = this.noise
      .sample(macroUv)
      .level(lod.add(MACRO_LOD_OFFSET).max(0))
      .rg.sub(0.5)
      .toVar();
    const warped = position.add(variation.mul(140));
    const uv = warped.mul(COVERAGE_SCALE).sub(this.drift);
    const broad = this.noise.sample(uv).level(lod).rg;
    const threshold = float(0.79)
      .sub(this.coverage.mul(0.65))
      .add(variation.x.mul(0.2));
    return vec3(broad, threshold);
  });

  readonly sample = Fn<
    [
      origin: Node<"vec3">,
      direction: Node<"vec3">,
      sun: Node<"vec3">,
      solarTint: Node<"vec3">,
    ],
    Node<"vec4">
  >(([origin, direction, sun, solarTint]) => {
    const cloud = vec4(0).toVar();

    If(
      direction.y
        .greaterThan(0.015)
        .and(origin.y.lessThan(CLOUD_HEIGHT))
        .and(this.coverage.greaterThan(0)),
      () => {
        const distance = this.layerDistance(origin, direction).toVar();
        const point = origin.xz.add(direction.xz.mul(distance)).toVar();
        const lod = distance.div(290).max(1).log2();
        const broad = this.broadDensity(point, lod).toVar();
        const warp = broad.rg.sub(0.5).mul(0.4);
        const detailUv = point
          .mul(DETAIL_SCALE)
          .sub(this.detailDrift)
          .add(warp);
        const detail = this.noise.sample(detailUv).level(lod).g;
        const body = broad.g.mul(0.82).add(detail.mul(0.18)).sub(broad.z);
        const density = smoothstep(-0.035, 0.2, body);
        const horizonFade = smoothstep(0.015, 0.12, direction.y);
        const alpha = density.mul(0.94).mul(horizonFade);

        const sunlight = this.broadDensity(
          point.add(sun.xz.mul(24)),
          lod,
        ).toVar();
        const lightPath = smoothstep(-0.055, 0.24, sunlight.g.sub(sunlight.z));
        const shading = float(1)
          .sub(lightPath.mul(0.65))
          .mul(float(1).sub(density.mul(0.23)));
        const facing = direction.dot(sun).max(0);
        const rim = facing.pow(9).mul(float(1).sub(density).mul(0.65).add(0.2));
        const day = smoothstep(-0.11, 0.24, sun.y);
        const ambient = mix(
          vec3(0.01, 0.015, 0.027),
          vec3(0.36, 0.42, 0.49),
          day,
        );
        const color = ambient
          .mul(float(1).sub(density.mul(0.55)))
          .add(solarTint.mul(shading.mul(0.8).add(rim)));
        cloud.assign(vec4(color, alpha));
      },
    );

    return cloud;
  });

  readonly visibility = Fn<
    [position: Node<"vec3">, sun: Node<"vec3">],
    Node<"float">
  >(([position, sun]) => {
    const visibility = float(1).toVar();

    If(
      sun.y
        .greaterThan(0)
        .and(position.y.lessThan(CLOUD_HEIGHT))
        .and(this.coverage.greaterThan(0)),
      () => {
        const distance = this.layerDistance(position, sun).toVar();
        const projection = position.xz.add(sun.xz.mul(distance));
        const distanceFade = smoothstep(700, 1900, distance).toVar();
        const lod = mix(2.5, 4.25, distanceFade);
        const broad = this.broadDensity(projection, lod).toVar();
        const density = smoothstep(-0.04, 0.27, broad.g.sub(broad.z));
        const strength = mix(0.62, 0.12, distanceFade);
        visibility.subAssign(density.mul(strength));
      },
    );

    return visibility;
  });
}
