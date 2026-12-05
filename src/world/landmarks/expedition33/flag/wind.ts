import { Fn, float, mix, vec2, vec3 } from "three/tsl";
import type { Node, TextureNode } from "three/webgpu";
import { gameTime } from "../../../../engine/loop/gameTime";
import { uniforms } from "./expedition33FlagConfig";
import { getParticleNormal, type ParticleBuffer } from "./data";

const EPSILON = 1e-5;
const GUST_TRAVEL_ACROSS_WIDTH = 0.3;
const GUST_BAND_HEIGHT = 0.21;
const GUST_BAND_OFFSET = 0.37;

export const getWindAcceleration = Fn<
  [
    positions: ParticleBuffer,
    index: Node<"uint">,
    coordinates: Node<"vec4">,
    velocity: Node<"vec3">,
    direction: Node<"vec2">,
    intensity: Node<"float">,
    noiseAtlas: TextureNode,
  ],
  Node<"vec3">
>(
  ([
    positions,
    index,
    coordinates,
    velocity,
    direction,
    intensity,
    noiseAtlas,
  ]) => {
    const widthRatio = coordinates.z;
    const heightRatio = coordinates.w;
    const windDirection = vec3(direction.x, 0, direction.y);

    const gustTime = gameTime.mul(uniforms.uGustSpeed);
    const gustU = gustTime.sub(widthRatio.mul(GUST_TRAVEL_ACROSS_WIDTH));
    const gustV = heightRatio.mul(GUST_BAND_HEIGHT).add(GUST_BAND_OFFSET);
    const gustUv = vec2(gustU, gustV);
    const gustNoise = noiseAtlas.sample(gustUv).r;
    const calmGust = float(1).sub(uniforms.uGustStrength);
    const strongGust = float(1).add(uniforms.uGustStrength);
    const gustFactor = mix(calmGust, strongGust, gustNoise);
    const baseWind = uniforms.uWindStrength.add(intensity);
    const windSpeed = baseWind.mul(gustFactor).mul(uniforms.uWindSpeed).max(0);

    const relativeWind = windDirection.mul(windSpeed).sub(velocity);
    const relativeSpeed = relativeWind.length().max(EPSILON);
    const normal = getParticleNormal(positions, index);
    const facing = normal.dot(relativeWind).div(relativeSpeed);

    const dragStrength = facing.abs().mul(relativeSpeed).mul(uniforms.uDrag);
    const drag = relativeWind.mul(dragStrength);
    const windAlongNormal = relativeWind.mul(facing.div(relativeSpeed));
    const acrossWind = normal.sub(windAlongNormal);
    const relativeSpeedSquared = relativeSpeed.mul(relativeSpeed);
    const liftStrength = facing.mul(relativeSpeedSquared).mul(uniforms.uLift);
    const lift = acrossWind.mul(liftStrength);
    return drag.add(lift);
  },
);
