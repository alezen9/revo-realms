import {
  Fn,
  TWO_PI,
  exp,
  float,
  hash,
  max,
  mix,
  mx_noise_float,
  sin,
  smoothstep,
  vec2,
  vec3,
} from "three/tsl";
import type { Node } from "three/webgpu";
import { wind } from "../../systems";
import { gameDeltaTime, gameTime } from "../../systems/time/gameTime";
import { uniforms } from "./config";

const computeWindResponse = Fn<[bladeScale: Node<"float">], Node<"float">>(
  ([bladeScale]) => {
    const t = bladeScale.div(uniforms.uBladeMaxScale).clamp();

    const linear = uniforms.uWindCurveP1.mul(3);

    const quadratic = uniforms.uWindCurveP2
      .mul(3)
      .sub(uniforms.uWindCurveP1.mul(6));

    const cubic = uniforms.uWindCurveP1
      .mul(3)
      .sub(uniforms.uWindCurveP2.mul(3))
      .add(1);

    return t.mul(linear.add(t.mul(quadratic.add(t.mul(cubic)))));
  },
);

const computeWindField = Fn<[worldPos: Node<"vec3">], Node<"vec3">>(
  ([worldPos]) => {
    const windDirection = wind.uDirection;
    const windEventIntensity = wind.uIntensityDirectional;

    const perpendicularDirection = vec2(
      windDirection.y.negate(),
      windDirection.x,
    );

    const travel = gameTime.mul(uniforms.uWindSpeed.mul(8));
    const fieldPosition = worldPos.xz
      .mul(uniforms.uWindUvScale.mul(0.04))
      .sub(windDirection.mul(travel));
    const broadNoise = mx_noise_float(fieldPosition).toVar();
    const detailNoise = mx_noise_float(
      fieldPosition
        .mul(2.7)
        .add(perpendicularDirection.mul(travel.mul(0.35)))
        .add(vec2(17.3, 41.7)),
    ).toVar();

    const gustField = broadNoise.mul(0.9).add(detailNoise.mul(0.35)).add(0.5);

    const gustThreshold = float(1).sub(uniforms.uWindGustCoverage);

    const gust = smoothstep(gustThreshold, gustThreshold.add(0.35), gustField);

    const gustStrength = gust.mul(mix(1, 1.8, windEventIntensity));
    const windStrength = uniforms.uWindStrength.mul(
      uniforms.uWindLull.add(
        float(1).sub(uniforms.uWindLull).mul(gustStrength),
      ),
    );

    const directionalVeer = broadNoise
      .mul(0.6)
      .add(detailNoise)
      .mul(uniforms.uWindEddyStrength);

    const targetDirection = windDirection
      .add(perpendicularDirection.mul(directionalVeer))
      .normalize();

    return vec3(targetDirection.mul(windStrength), gust);
  },
);

export const computeDetailedWind = Fn<
  [
    previousWindXZ: Node<"vec2">,
    worldPos: Node<"vec3">,
    positionNoise: Node<"float">,
    resetWind: Node<"float">,
  ],
  Node<"vec3">
>(([previousWindXZ, worldPos, positionNoise, resetWind]) => {
  const windField = computeWindField(worldPos).toVar();
  const targetWindXZ = windField.xy;
  const gust = windField.z;

  const responseRate = mix(3, 7, positionNoise).mul(mix(0.65, 1, gust));

  const responseFactor = float(1).sub(
    exp(responseRate.mul(gameDeltaTime).negate()),
  );

  const windDelta = targetWindXZ.sub(previousWindXZ);

  const smoothedWindXZ = previousWindXZ.add(windDelta.mul(responseFactor));

  const nextWindXZ = mix(smoothedWindXZ, targetWindXZ, resetWind);

  return vec3(nextWindXZ, gust);
});

export const computeBladeDeformation = Fn<
  [
    windXZ: Node<"vec2">,
    gust: Node<"float">,
    worldPos: Node<"vec3">,
    scaleY: Node<"float">,
    bladeIndex: Node<"uint">,
  ],
  Node<"vec2">
>(([windXZ, gust, worldPos, scaleY, bladeIndex]) => {
  const bladeSeed = hash(bladeIndex);

  const scaleWindResponse = computeWindResponse(scaleY);

  const windIntensity = windXZ.dot(windXZ).mul(3.5).clamp();

  const gustInfluence = smoothstep(0.2, 1, gust);

  const windActivity = max(windIntensity, gustInfluence.mul(0.45));

  const swayEnvelope = mix(0.35, 1, gust);

  const perpendicularDirection = vec2(
    wind.uDirection.y.negate(),
    wind.uDirection.x,
  );
  const downwindDistance = worldPos.xz.dot(wind.uDirection);
  const crossWindDistance = worldPos.xz.dot(perpendicularDirection);
  const bladeLag = bladeSeed.mul(TWO_PI);
  const swayTime = gameTime.mul(uniforms.uWindSpeed.mul(28));

  const swellPhase = downwindDistance
    .mul(0.3)
    .sub(swayTime.mul(mix(0.8, 1.2, bladeSeed)))
    .add(bladeLag);
  const ripplePhase = downwindDistance
    .mul(0.8)
    .add(crossWindDistance.mul(0.5))
    .sub(swayTime.mul(1.7))
    .add(bladeLag.mul(2));
  const crossSwayPhase = swellPhase.mul(0.6).add(crossWindDistance.mul(0.2));

  const downwindSway = sin(swellPhase).mul(0.4).add(sin(ripplePhase).mul(0.2));
  const crossSway = sin(crossSwayPhase).mul(0.6);

  const ambientOffset = wind.uDirection
    .mul(downwindSway)
    .add(perpendicularDirection.mul(crossSway))
    .mul(uniforms.uAmbientSwayStrength)
    .mul(swayEnvelope);

  const bendStrength = uniforms.uBaseBending
    .mul(scaleWindResponse)
    .mul(mix(0.7, 1.3, bladeSeed));

  const flutterPhase = bladeSeed
    .mul(97.13)
    .fract()
    .mul(TWO_PI)
    .add(worldPos.x.mul(0.13))
    .add(worldPos.z.mul(0.07));

  const flutterTime = gameTime
    .mul(uniforms.uWindSpeed.mul(65))
    .mul(mix(0.8, 1.4, bladeSeed));

  const flutter = sin(flutterTime.add(flutterPhase))
    .mul(uniforms.uAmbientSwayStrength)
    .mul(mix(0.2, 0.65, windActivity))
    .mul(bendStrength);

  const windBend = windXZ.mul(bendStrength);
  const ambientBend = ambientOffset.mul(scaleWindResponse);
  const flutterBend = perpendicularDirection.mul(flutter);

  return windBend.add(ambientBend).add(flutterBend);
});

export const computeDistantWind = Fn<[worldPos: Node<"vec3">], Node<"vec3">>(
  ([worldPos]) => computeWindField(worldPos),
);

export const computeDistantBladeDeformation = Fn<
  [
    windXZ: Node<"vec2">,
    gust: Node<"float">,
    scaleY: Node<"float">,
    bladeIndex: Node<"uint">,
  ],
  Node<"vec2">
>(([windXZ, gust, scaleY, bladeIndex]) => {
  const scaleWindResponse = computeWindResponse(scaleY);

  const perpendicularDirection = vec2(
    wind.uDirection.y.negate(),
    wind.uDirection.x,
  );

  const bladeSeed = hash(bladeIndex.add(613));
  const strengthVariation = mix(0.7, 1.3, bladeSeed);

  const flutterPhase = bladeSeed.mul(97.13).fract().mul(TWO_PI);

  const flutterTime = gameTime
    .mul(uniforms.uWindSpeed.mul(65))
    .mul(mix(0.8, 1.4, bladeSeed));

  const flutter = sin(flutterTime.add(flutterPhase)).mul(
    uniforms.uAmbientSwayStrength.mul(mix(0.2, 0.65, gust)),
  );

  const broadSway = gust
    .sub(0.5)
    .mul(uniforms.uAmbientSwayStrength.mul(0.7))
    .add(flutter);

  const bendStrength = uniforms.uBaseBending
    .mul(scaleWindResponse)
    .mul(strengthVariation);

  const windBend = windXZ.mul(bendStrength);

  const broadSwayBend = perpendicularDirection.mul(
    broadSway.mul(scaleWindResponse),
  );

  return windBend.add(broadSwayBend);
});
