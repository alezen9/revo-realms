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
import { debugPanel } from "../../debug/DebugPanel";
import { weatherState } from "../../environment/weatherState";

const CLOUD_HEIGHT = 170;
const CURVATURE = 1 / 20000;
const REGION_SCALE = 1 / 3600;
const SHAPE_SCALE = 1 / 520;
const DETAIL_SCALE = 1 / 130;
const REGION_ANGLE = (31 * Math.PI) / 180;
const REGION_COS = Math.cos(REGION_ANGLE);
const REGION_SIN = Math.sin(REGION_ANGLE);
const REGION_LOD_OFFSET = Math.log2(REGION_SCALE / SHAPE_SCALE);
const DETAIL_LOD_OFFSET = Math.log2(DETAIL_SCALE / SHAPE_SCALE);
const SHAPE_FOOTPRINT = 569;
// the perlin channel sits in a narrow band around its mean, so the layer works in standard deviations
const NOISE_MEAN = 0.49;
const NOISE_SPREAD = 0.09;
const COVER_EDGE = 2.3;
const REGION_STRENGTH = 0.9;
const DETAIL_WEIGHT = 0.45;
const OPTICAL_DEPTH = 2.2;
const SHADOW_OPTICAL_DEPTH = 1.6;
const SELF_SHADOW = 0.3;
const WIND_Z_RATIO = 0.31;
const REGION_WIND = 0.5;
const DETAIL_WIND = 1.5;
const DETAIL_Z_RATIO = 0.55;

export class CloudLayer {
  private readonly coverage = uniform(weatherState.cloudCover);
  private readonly regionDrift = uniform(new Vector2(0.37, 0.71));
  private readonly shapeDrift = uniform(new Vector2());
  private readonly detailDrift = uniform(new Vector2(0.13, 0.29));
  private readonly noise;

  constructor(noise: Texture) {
    this.noise = texture(noise);
    const folder = debugPanel.atmosphere.addFolder({
      title: "Clouds",
      expanded: false,
    });
    folder.addBinding(weatherState, "cloudCover", {
      label: "Cloud cover",
      min: 0,
      max: 1,
      step: 0.01,
    });
    folder.addBinding(weatherState, "cloudSpeed", {
      label: "Cloud speed",
      min: 0,
      max: 12,
      step: 0.1,
    });
  }

  update(delta: number) {
    const { cloudCover, cloudSpeed } = weatherState;
    this.coverage.value = cloudCover;
    const windX = cloudSpeed * delta;
    const windZ = windX * WIND_Z_RATIO;
    const regionX = (windX * REGION_COS - windZ * REGION_SIN) * REGION_WIND;
    const regionZ = (windX * REGION_SIN + windZ * REGION_COS) * REGION_WIND;
    const detailX = windX * DETAIL_WIND;
    const detailZ = detailX * DETAIL_Z_RATIO;
    advanceDrift(this.regionDrift.value, regionX, regionZ, REGION_SCALE);
    advanceDrift(this.shapeDrift.value, windX, windZ, SHAPE_SCALE);
    advanceDrift(this.detailDrift.value, detailX, detailZ, DETAIL_SCALE);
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

  // one field shifting both cover and softness keeps clear and crowded stretches apart
  private shapeAt = Fn<
    [position: Node<"vec2">, lod: Node<"float">],
    Node<"vec3">
  >(([position, lod]) => {
    const rotated = vec2(
      position.x.mul(REGION_COS).sub(position.y.mul(REGION_SIN)),
      position.x.mul(REGION_SIN).add(position.y.mul(REGION_COS)),
    );
    const regionUv = rotated.mul(REGION_SCALE).sub(this.regionDrift);
    const regionLod = lod.add(REGION_LOD_OFFSET).max(0);
    const regionNoise = this.noise.sample(regionUv).level(regionLod).g;
    const region = regionNoise.sub(NOISE_MEAN).div(NOISE_SPREAD).toVar();
    const shapeUv = position.mul(SHAPE_SCALE).sub(this.shapeDrift);
    const shapeNoise = this.noise.sample(shapeUv).level(lod).g;
    const shape = shapeNoise.sub(NOISE_MEAN).div(NOISE_SPREAD);
    const threshold = float(COVER_EDGE)
      .sub(this.coverage.mul(2 * COVER_EDGE))
      .sub(region.mul(REGION_STRENGTH));
    const softness = float(1.5).sub(region.mul(0.4)).clamp(0.9, 2.2);
    return vec3(shape, threshold, softness);
  });

  // squared onset keeps the edge soft, the linear tail lets big clouds block more light
  private opticalDepth = Fn<
    [body: Node<"float">, shape: Node<"vec3">],
    Node<"float">
  >(([body, shape]) => {
    const thickness = body.sub(shape.y).max(0).div(shape.z);
    return thickness.mul(thickness).div(thickness.add(1));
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
        // a low ray crosses the layer at a grazing angle, so one pixel covers more noise
        const footprint = distance.div(direction.y.mul(SHAPE_FOOTPRINT));
        const lod = footprint.max(1).log2().toVar();
        const shape = this.shapeAt(point, lod).toVar();
        const detailUv = point.mul(DETAIL_SCALE).sub(this.detailDrift);
        const detailLod = lod.add(DETAIL_LOD_OFFSET);
        const detailNoise = this.noise.sample(detailUv).level(detailLod).g;
        const detail = detailNoise.sub(NOISE_MEAN).div(NOISE_SPREAD);
        const body = shape.x.add(detail.mul(DETAIL_WEIGHT));
        const depth = this.opticalDepth(body, shape).toVar();
        const opacity = float(1).sub(depth.mul(-OPTICAL_DEPTH).exp()).toVar();
        const horizonFade = smoothstep(0.015, 0.12, direction.y);
        const alpha = opacity.mul(horizonFade);

        const lit = depth.mul(-SELF_SHADOW).exp();
        const facing = direction.dot(sun).max(0);
        const silver = facing
          .pow(8)
          .mul(float(1).sub(opacity).mul(0.7).add(0.15));
        const day = smoothstep(-0.11, 0.24, sun.y);
        const ambient = mix(
          vec3(0.01, 0.015, 0.027),
          vec3(0.36, 0.42, 0.49),
          day,
        );
        const color = ambient
          .mul(float(1).sub(opacity.mul(0.45)))
          .add(solarTint.mul(lit.mul(0.8).add(silver)));
        cloud.assign(vec4(color, alpha));
      },
    );

    return cloud;
  });

  readonly traceSunlight = Fn<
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
        const distanceFade = smoothstep(700, 1900, distance);
        const lod = mix(1.5, 3.3, distanceFade);
        const shape = this.shapeAt(projection, lod).toVar();
        const depth = this.opticalDepth(shape.x, shape);
        visibility.assign(depth.mul(-SHADOW_OPTICAL_DEPTH).exp());
      },
    );

    return visibility;
  });
}

const advanceDrift = (drift: Vector2, x: number, z: number, scale: number) => {
  drift.set((drift.x + x * scale) % 1, (drift.y + z * scale) % 1);
};
