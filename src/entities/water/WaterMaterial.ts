import { Matrix4, NoBlending } from "three";
import {
  cameraFar,
  cameraNear,
  cameraPosition,
  Discard,
  dot,
  dFdx,
  dFdy,
  exp,
  float,
  Fn,
  max,
  mix,
  normalize,
  perspectiveDepthToViewZ,
  positionView,
  positionWorld,
  pow,
  reflect,
  screenUV,
  screenSize,
  smoothstep,
  step,
  texture,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { gameTime } from "../../systems/time/gameTime";
import { blendRNM } from "../../shaders/normals";
import {
  assets,
  atmosphere,
  environment,
  graphics,
  lighting,
} from "../../systems";
import { uniforms } from "./waterConfig";
import type { WaterRipples } from "./WaterRipples";
import { computeRainRippleSlope } from "./waterRainRipples";
import { WireframeBasicMaterial } from "../../systems/rendering/WireframeMaterials";

export class WaterMaterial extends WireframeBasicMaterial {
  constructor(surfaceMatrixWorld: Matrix4, ripples: WaterRipples) {
    super();
    const { uTworld, uBworld, uNworld } = uniforms;
    uTworld.value.set(1, 0, 0).transformDirection(surfaceMatrixWorld);
    uBworld.value.set(0, 0, -1).transformDirection(surfaceMatrixWorld);
    uNworld.value.set(0, 1, 0).transformDirection(surfaceMatrixWorld);
    this.createMaterial(ripples);
  }

  private createMaterial(ripples: WaterRipples) {
    this.transparent = true;
    this.blending = NoBlending;

    this.colorNode = Fn(() => this.shade(ripples))();
  }

  private shade(ripples: WaterRipples) {
    const mainSceneDepth = graphics.mainSceneDepthNode;
    const fragLinear = positionView.z.negate();
    const zNdc = mainSceneDepth.sample(screenUV).r;
    const zLinear = perspectiveDepthToViewZ(
      zNdc,
      cameraNear,
      cameraFar,
    ).negate();
    const fragmentDepth = zLinear.sub(fragLinear);
    // reciprocal depth is linear in screen space for this flat surface
    const inverseDepth = fragLinear.max(0.0001).reciprocal();
    const inverseDepthGradient = vec2(
      dFdx(inverseDepth),
      dFdy(inverseDepth),
    ).toVar();
    if (!this.wireframe) Discard(fragmentDepth.lessThan(0));

    const speed = gameTime.mul(uniforms.uSpeed);
    const frequency = uniforms.uNoiseScrollDir.mul(speed);
    const nUV1 = uv().add(frequency).mul(uniforms.uUvScale.mul(1.37)).fract();
    const tex1 = texture(assets.resources.normVeinWater, nUV1);
    const nUV2 = uv().sub(frequency).mul(uniforms.uUvScale.mul(0.73)).fract();
    const tex2 = texture(assets.resources.normVeinWater, nUV2);
    // the blend normalizes its result and is homogeneous in both inputs
    const blendedTsn = blendRNM(tex1.rgb.mul(2).sub(1), tex2.rgb.mul(2).sub(1));
    const rippleSlope = ripples.sampleSlope(positionWorld.xz);
    const rainNormal = computeRainRippleSlope(
      positionWorld.xz,
      gameTime,
      environment.uRainRate,
    );
    const rippleShading = rippleSlope.mul(uniforms.uRippleShading);
    const rippleNormal = rippleShading.add(rainNormal);
    const ambientSlope = blendedTsn.xy.mul(uniforms.uNormalScale);
    const surface = vec3(ambientSlope.add(rippleNormal), blendedTsn.z);
    const normal = surface.x
      .mul(uniforms.uTworld)
      .add(surface.y.mul(uniforms.uBworld))
      .add(surface.z.mul(uniforms.uNworld))
      .normalize();
    const waterDepth = fragmentDepth.div(uniforms.uDepthDistance).clamp();

    const distortionStrength = mix(
      uniforms.uRefractionStrength,
      uniforms.uRefractionStrength.mul(1.5),
      waterDepth,
    );
    const { uPlayerPosition, uPlayerRadius, uPlayerRefractionReach } = uniforms;
    const playerDistance = positionWorld.xz.distance(uPlayerPosition.xz);
    const playerFadeEnd = uPlayerRadius.add(uPlayerRefractionReach);
    const playerProximity = smoothstep(
      playerFadeEnd,
      uPlayerRadius,
      playerDistance,
    );
    const rippleRefractionScale = mix(
      uniforms.uRippleRefraction,
      uniforms.uPlayerRippleRefraction,
      playerProximity,
    );
    const rippleRefraction = smoothstep(0.05, 0.85, fragmentDepth).mul(
      rippleRefractionScale,
    );
    const refractionSlope = ambientSlope.add(rippleSlope.mul(rippleRefraction));
    const refractionNormal = vec3(refractionSlope, blendedTsn.z);
    const refractionScale = dot(refractionNormal, refractionNormal)
      .max(0.000001)
      .inverseSqrt();
    const distortion = refractionSlope
      .mul(refractionScale)
      .mul(distortionStrength);
    const refractedScreenUv = screenUV.add(distortion).clamp();
    const zNdcRefr = mainSceneDepth.sample(refractedScreenUv).r;
    const zLinearRefr = perspectiveDepthToViewZ(
      zNdcRefr,
      cameraNear,
      cameraFar,
    ).negate();
    const offsetPixels = refractedScreenUv.sub(screenUV).mul(screenSize);
    const offsetInverseDepth = inverseDepth.add(
      dot(inverseDepthGradient, offsetPixels),
    );
    const refractedWaterDepth = offsetInverseDepth.max(0.000001).reciprocal();
    const fragmentDepthRefr = zLinearRefr.sub(refractedWaterDepth);
    const isSafe = step(0, fragmentDepthRefr);
    const waterDepthRefr = fragmentDepthRefr
      .div(uniforms.uDepthDistance)
      .clamp();
    const safeScreenUv = mix(screenUV, refractedScreenUv, isSafe).clamp();
    const screenColor = graphics.sampleMainSceneColor(safeScreenUv).rgb;

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const reflectionSlope = surface.xy.mul(uniforms.uReflectionDistortion);
    const reflectionNormal = reflectionSlope.x
      .mul(uniforms.uTworld)
      .add(reflectionSlope.y.mul(uniforms.uBworld))
      .add(surface.z.mul(uniforms.uNworld))
      .normalize();
    const reflectVector = reflect(viewDir.negate(), reflectionNormal);
    const sky = graphics.sky;
    const reflectedSky = sky.sampleSky(reflectVector);
    const reflectedStars = sky.sampleCelestialLight(
      reflectVector,
      reflectedSky.a,
    );
    const reflectedColor = reflectedSky.rgb.add(reflectedStars);

    const cosTheta = dot(normal, viewDir).clamp();
    const F0 = float(0.02);
    const grazingAngle = float(1.0).sub(cosTheta);
    const grazingAnglePow5 = grazingAngle
      .mul(grazingAngle)
      .mul(grazingAngle)
      .mul(grazingAngle)
      .mul(grazingAngle);
    const reflectanceRange = float(1).sub(F0);
    const fresnelSchlick = F0.add(reflectanceRange.mul(grazingAnglePow5));
    const fresnelWeight = fresnelSchlick.mul(uniforms.uFresnelScale).clamp();

    const sigma = uniforms.uAbsorptionRGB.mul(uniforms.uAbsorptionScale);
    const waterThickness = mix(waterDepth, waterDepthRefr, isSafe);
    const transmittance = exp(sigma.negate().mul(waterThickness));
    const tintColor = uniforms.uInscatterTint
      .mul(uniforms.uInscatterStrength)
      .mul(lighting.uUnlitSurfaceLight);
    const throughWater = mix(tintColor, screenColor, transmittance);

    const tsnHighlights = vec3(
      blendedTsn.xy.mul(uniforms.uHighlightsSpread).add(rippleNormal),
      blendedTsn.z,
    );
    const normalHighlights = tsnHighlights.x
      .mul(uniforms.uTworld)
      .add(tsnHighlights.y.mul(uniforms.uBworld))
      .add(tsnHighlights.z.mul(uniforms.uNworld))
      .normalize();
    const { uDirectLightDirection, uDirectLightRadiance } = lighting;
    const reflectedLight = reflect(uDirectLightDirection, normalHighlights);
    const align = max(dot(reflectedLight, viewDir), 0);
    const spec = pow(align, uniforms.uShininess);
    const fresnelSpecBoost = mix(
      1,
      fresnelSchlick,
      uniforms.uHighlightFresnelInfluence,
    );
    const highlightsDepthOpacity = smoothstep(
      0,
      uniforms.uHighlightsDepthOpacityScale,
      waterThickness,
    );
    const towardLight = uDirectLightDirection.negate();
    const cloudLight = graphics.cloudShadow.sampleLightTransmission(
      positionWorld,
      towardLight,
    );
    const glintWeight = spec
      .mul(uniforms.uHighlightsGlow)
      .mul(fresnelSpecBoost)
      .mul(highlightsDepthOpacity)
      .mul(cloudLight);
    const glint = uDirectLightRadiance.rgb
      .mul(uniforms.uHighlightTint.rgb)
      .mul(glintWeight);

    const distanceXZSquared = dot(
      positionWorld.xz.sub(cameraPosition.xz),
      positionWorld.xz.sub(cameraPosition.xz),
    );

    const min2 = uniforms.uMinDist.mul(uniforms.uMinDist);
    const max2 = uniforms.uMaxDist.mul(uniforms.uMaxDist);

    const distOpacity = smoothstep(min2, max2, distanceXZSquared)
      .add(uniforms.uMinOpacity)
      .clamp();

    const depthOpacity = smoothstep(
      0,
      uniforms.uDepthOpacityScale,
      waterThickness,
    );

    const opacity = distOpacity.mul(depthOpacity).clamp();

    const shadedWater = mix(throughWater, reflectedColor, fresnelWeight);
    const color = mix(screenColor, shadedWater, opacity);
    const litWater = color.add(glint);
    return atmosphere.applyAerialPerspective(litWater, fragLinear);
  }
}
