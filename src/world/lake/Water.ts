import { Box3, Color, Matrix4, NoBlending, Vector2, Vector3 } from "three";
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
  If,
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
  uniform,
  uv,
  vec2,
  vec3,
} from "three/tsl";
import { MeshBasicNodeMaterial } from "three/webgpu";
import { rippleSettings, rippleUniforms, WaterRipples } from "./WaterRipples";
import { landmarks } from "../Landmarks";
import { uGameTimeInSeconds } from "../../engine/loop/gameTime";
import { blendRNM } from "../../engine/render/shaderLibrary/normals";
import { framePipeline } from "../../engine/render/FramePipeline";
import { atmosphere } from "../../engine/render/atmosphere/Atmosphere";
import { pipelineWarmup } from "../../engine/render/PipelineWarmup";
import { assets } from "../../engine/assets/Assets";
import { stage } from "../../engine/render/Stage";
import { debugPanel } from "../../engine/debug/DebugPanel";
import { weatherSystem } from "../weather/WeatherSystem";

const uniforms = {
  uRippleShading: uniform(0.5),
  uRippleRefraction: uniform(0.16),
  uPlayerRippleRefraction: uniform(0.03),
  uPlayerRefractionReach: uniform(1.5),
  uUvScale: uniform(7),
  uNormalScale: uniform(0.05),
  uRefractionStrength: uniform(0.1),
  uReflectionDistortion: uniform(1),
  uFresnelScale: uniform(1),
  uSpeed: uniform(0.03),
  uNoiseScrollDir: uniform(new Vector2(0.1, 0)),
  uShininess: uniform(180),
  uMinDist: uniform(0),
  uMaxDist: uniform(0),
  uHighlightTint: uniform(new Color(1, 1, 1)),
  uTworld: uniform(new Vector3()),
  uBworld: uniform(new Vector3()),
  uNworld: uniform(new Vector3()),
  uHighlightsGlow: uniform(1.35),
  uHighlightFresnelInfluence: uniform(0.35),
  uDepthDistance: uniform(20),
  uAbsorptionRGB: uniform(new Vector3(0.25, 0.12, 0.14)),
  uInscatterTint: uniform(new Color(0.025, 0.075, 0.075)),
  uInscatterStrength: uniform(0.25),
  uAbsorptionScale: uniform(15),
  uMinOpacity: uniform(0.5),
  uHighlightsSpread: uniform(0.23),
  uDepthOpacityScale: uniform(0.1),
  uHighlightsDepthOpacityScale: uniform(0.05),
  uIceColor: uniform(new Color(0.78, 0.85, 0.9).convertSRGBToLinear()),
};

export class Water {
  readonly ripples: WaterRipples;
  readonly surfaceHeight: number;

  constructor() {
    const lakeSurface = assets.getMesh(
      "lake-surface",
      assets.resources.terrainModel,
    );

    const lakeBounds = new Box3().setFromObject(lakeSurface, true);
    this.surfaceHeight = lakeBounds.min.y;
    this.ripples = new WaterRipples(lakeBounds);
    pipelineWarmup.registerTask({
      prepare: this.ripples.compileAsync,
      restore: () => {},
    });
    lakeSurface.material = new WaterMaterial(
      lakeSurface.matrixWorld,
      this.ripples,
    );
    framePipeline.setPass(
      "water-ripples",
      this.ripples,
      this.ripples.getIsRippling,
    );

    const { boundingSphere } = lakeSurface.geometry;
    if (boundingSphere) boundingSphere.radius *= 0.75;

    stage.waterScene.add(lakeSurface);

    landmarks.register({
      name: "Reedmere",
      icon: "water",
      position: lakeSurface.position,
      arrivalRadius: 90,
    });

    this.debug();
  }

  update(
    delta: number,
    playerPosition: Vector3,
    playerRadius: number,
    isInWater: boolean,
  ) {
    rippleUniforms.uPlayerPosition.value.copy(playerPosition);
    rippleUniforms.uPlayerRadius.value = playerRadius;
    this.ripples.trackPlayer(delta, isInWater);
  }

  private debug() {
    const folder = debugPanel.world.addFolder({
      title: "Water",
      expanded: false,
    });

    const ripples = folder.addFolder({ title: "Ripples", expanded: true });
    ripples.addBinding(rippleSettings, "strength", {
      label: "Strength",
      min: 0,
      max: 1,
      step: 0.01,
    });
    ripples.addBinding(rippleSettings, "speed", {
      label: "Speed",
      min: 0.5,
      max: 6,
      step: 0.1,
    });
    ripples.addBinding(rippleSettings, "lifetime", {
      label: "Lifetime",
      min: 0.5,
      max: 8,
      step: 0.1,
    });
    ripples.addBinding(rippleSettings, "splashStrength", {
      label: "Frog splash",
      min: 0,
      max: 1,
      step: 0.01,
    });
    ripples.addBinding(uniforms.uRippleShading, "value", {
      label: "Shading",
      min: 0,
      max: 1,
      step: 0.01,
    });
    ripples.addBinding(uniforms.uRippleRefraction, "value", {
      label: "Refraction",
      min: 0,
      max: 1,
      step: 0.01,
    });
    ripples.addBinding(uniforms.uPlayerRippleRefraction, "value", {
      label: "Under player",
      min: 0,
      max: 1,
      step: 0.01,
    });
    ripples.addBinding(uniforms.uPlayerRefractionReach, "value", {
      label: "Player fade",
      min: 0,
      max: 5,
      step: 0.1,
    });

    const waves = folder.addFolder({
      title: "Waves",
      expanded: true,
    });

    waves.addBinding(uniforms.uSpeed, "value", {
      label: "Speed",
    });
    waves.addBinding(uniforms.uNormalScale, "value", {
      label: "Normal scale",
    });
    waves.addBinding(uniforms.uUvScale, "value", {
      label: "UV scale",
    });

    const highlights = folder.addFolder({
      title: "Highlights",
      expanded: true,
    });

    highlights.addBinding(uniforms.uShininess, "value", {
      label: "Shininess",
    });
    highlights.addBinding(uniforms.uHighlightsGlow, "value", {
      label: "Highlights glow",
    });
    highlights.addBinding(uniforms.uHighlightFresnelInfluence, "value", {
      label: "Highlight fresnel influence",
    });
    highlights.addBinding(uniforms.uHighlightTint, "value", {
      label: "Highlight tint",
      view: "color",
      color: { type: "float" },
    });
    highlights.addBinding(uniforms.uHighlightsSpread, "value", {
      label: "Highlights spread",
    });
    highlights.addBinding(uniforms.uHighlightsDepthOpacityScale, "value", {
      label: "Highlights depth opacity scale",
      step: 0.001,
    });

    const reflectionsAndRefraction = folder.addFolder({
      title: "Reflections / Refraction",
      expanded: true,
    });
    reflectionsAndRefraction.addBinding(uniforms.uRefractionStrength, "value", {
      label: "Refraction strength",
    });
    reflectionsAndRefraction.addBinding(
      uniforms.uReflectionDistortion,
      "value",
      {
        label: "Reflection distortion",
        min: 0,
        max: 4,
        step: 0.05,
      },
    );
    reflectionsAndRefraction.addBinding(uniforms.uFresnelScale, "value", {
      label: "Fresnel scale",
    });

    const beerLambert = folder.addFolder({
      title: "Beer-Lambert",
      expanded: true,
    });
    beerLambert.addBinding(uniforms.uInscatterStrength, "value", {
      label: "Inscatter strength",
    });
    beerLambert.addBinding(uniforms.uInscatterTint, "value", {
      label: "Inscatter tint",
      view: "color",
      color: { type: "float" },
    });
    beerLambert.addBinding(uniforms.uAbsorptionRGB, "value", {
      label: "Absorption RGB",
    });
    beerLambert.addBinding(uniforms.uAbsorptionScale, "value", {
      label: "Absorption scale",
    });

    const general = folder.addFolder({
      title: "General",
      expanded: true,
    });
    general.addBinding(uniforms.uMinOpacity, "value", {
      label: "Min opacity",
    });
    general.addBinding(uniforms.uMinDist, "value", {
      label: "Min distance",
    });
    general.addBinding(uniforms.uMaxDist, "value", {
      label: "Max distance",
    });
    general.addBinding(uniforms.uDepthDistance, "value", {
      label: "Depth distance",
    });
    general.addBinding(uniforms.uDepthOpacityScale, "value", {
      label: "Depth opacity scale",
    });
  }
}

class WaterMaterial extends MeshBasicNodeMaterial {
  private readonly ripples: WaterRipples;

  constructor(surfaceMatrixWorld: Matrix4, ripples: WaterRipples) {
    super();
    this.ripples = ripples;
    const { uTworld, uBworld, uNworld } = uniforms;
    uTworld.value.set(1, 0, 0).transformDirection(surfaceMatrixWorld);
    uBworld.value.set(0, 0, -1).transformDirection(surfaceMatrixWorld);
    uNworld.value.set(0, 1, 0).transformDirection(surfaceMatrixWorld);
    this.transparent = true;
    this.blending = NoBlending;
    this.colorNode = this.shade();
    // alpha -> distance to the water surface in meters, zero outside the lake
    this.opacityNode = positionView.length();
  }

  private shade = Fn(() => {
    const { mainSceneDepthNode: mainSceneDepth } = framePipeline;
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
    Discard(fragmentDepth.lessThan(0));

    const speed = uGameTimeInSeconds.mul(uniforms.uSpeed);
    const frequency = uniforms.uNoiseScrollDir.mul(speed);
    const nUV1 = uv().add(frequency).mul(uniforms.uUvScale.mul(1.37)).fract();
    const tex1 = texture(assets.resources.normVeinWater, nUV1);
    const nUV2 = uv().sub(frequency).mul(uniforms.uUvScale.mul(0.73)).fract();
    const tex2 = texture(assets.resources.normVeinWater, nUV2);
    // the blend normalizes its result and is homogeneous in both inputs
    const blendedTsn = blendRNM(tex1.rgb.mul(2).sub(1), tex2.rgb.mul(2).sub(1));
    const rippleSlope = this.ripples.sampleSlope(positionWorld.xz);
    const rippleNormal = rippleSlope.mul(uniforms.uRippleShading);
    const ambientSlope = blendedTsn.xy.mul(uniforms.uNormalScale);
    const surface = vec3(ambientSlope.add(rippleNormal), blendedTsn.z);
    const surfaceSlopeWorld = surface.x
      .mul(uniforms.uTworld)
      .add(surface.y.mul(uniforms.uBworld))
      .toVar();
    const surfaceUpWorld = surface.z.mul(uniforms.uNworld);
    const normal = surfaceSlopeWorld.add(surfaceUpWorld).normalize();
    const waterDepth = fragmentDepth.div(uniforms.uDepthDistance).clamp();

    const distortionStrength = mix(
      uniforms.uRefractionStrength,
      uniforms.uRefractionStrength.mul(1.5),
      waterDepth,
    );
    const { uPlayerPosition, uPlayerRadius } = rippleUniforms;
    const { uPlayerRefractionReach } = uniforms;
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
    const screenColor =
      framePipeline.mainSceneColorNode.sample(safeScreenUv).rgb;

    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const reflectionNormal = surfaceSlopeWorld
      .mul(uniforms.uReflectionDistortion)
      .add(surfaceUpWorld)
      .normalize();
    const reflectedDirection = reflect(viewDir.negate(), reflectionNormal);
    const reflectedColor = atmosphere.sampleReflection(
      positionWorld,
      reflectedDirection,
    );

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
    const tintColor = uniforms.uInscatterTint.rgb
      .mul(uniforms.uInscatterStrength)
      .mul(atmosphere.uSkyIrradianceUp.rgb);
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
    const reflectedLight = reflect(
      atmosphere.uSunDirection.negate(),
      normalHighlights,
    );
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
    const sunGlint = spec
      .mul(uniforms.uHighlightsGlow)
      .mul(fresnelSpecBoost)
      .mul(highlightsDepthOpacity);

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
    const highlights = vec3(0).toVar();
    If(
      sunGlint.greaterThan(0.0001).and(atmosphere.sunIntensity.greaterThan(0)),
      () => {
        const cloudVisibility = atmosphere.sunlightThroughClouds(positionWorld);
        highlights.assign(
          atmosphere.sunRadiance.rgb
            .mul(uniforms.uHighlightTint.rgb)
            .mul(sunGlint.mul(cloudVisibility)),
        );
      },
    );
    const water = color.add(highlights);
    const skyLight = atmosphere.uSkyIrradianceUp.rgb;
    const sunHeight = atmosphere.uSunDirection.y.max(0);
    const sunLight = atmosphere.sunRadiance.rgb.mul(sunHeight);
    const ice = skyLight.add(sunLight).mul(uniforms.uIceColor).div(Math.PI);
    return mix(water, ice, weatherSystem.uLakeIce.mul(0.85));
  });
}
