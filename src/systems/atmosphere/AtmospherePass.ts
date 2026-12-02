import { HalfFloatType, Matrix4, Vector3, type PerspectiveCamera } from "three";
import {
  acos,
  asin,
  cos,
  exp,
  float,
  Fn,
  getViewPosition,
  If,
  instanceIndex,
  Loop,
  PI,
  screenUV,
  select,
  sin,
  sqrt,
  step,
  storageTexture3D,
  texture,
  texture3D,
  uniform,
  uvec3,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import {
  NodeMaterial,
  QuadMesh,
  RenderTarget,
  Storage3DTexture,
  type Node,
  type WebGPURenderer,
} from "three/webgpu";
import type { DebugFolder } from "../debug/DebugPanel";
import type { Environment } from "../world/Environment";
import { config, uniforms } from "./atmosphereConfig";
import {
  computeSunTransmittance,
  integrateSkyLight,
  type MediumScales,
  type SkyLight,
} from "./atmosphereLight";
import {
  computeCosZenithAlongRay,
  computeDistanceToGround,
  computeDistanceToTop,
  computeExtinction,
  computeHorizonDip,
  computeMiePhase,
  computeMieScattering,
  computeMultiScatteringPoint,
  computeMultiScatteringUv,
  computePlanetShadow,
  computeRadiusAlongRay,
  computeRayleighPhase,
  computeRayleighScattering,
  computeSkyViewElevation,
  computeSkyViewV,
  computeSunCosZenithAlongRay,
  computeTransmittanceRay,
  computeTransmittanceUv,
} from "./atmosphereMath";

const {
  GROUND_RADIUS_IN_KILOMETERS: GROUND_RADIUS,
  GROUND_ALBEDO,
  SUN_ILLUMINANCE,
  TRANSMITTANCE_WIDTH,
  TRANSMITTANCE_HEIGHT,
  TRANSMITTANCE_STEPS,
  MULTI_SCATTERING_SIZE,
  MULTI_SCATTERING_STEPS,
  MULTI_SCATTERING_DIRECTIONS_PER_SIDE,
  SKY_VIEW_WIDTH,
  SKY_VIEW_HEIGHT,
  SKY_VIEW_STEPS,
  MIN_CAMERA_ALTITUDE_IN_KILOMETERS,
} = config;
const METERS_PER_KILOMETER = 1000;
const MIN_ALTITUDE_CHANGE_IN_KILOMETERS = 0.001;
const ISOTROPIC_PHASE = 1 / (4 * Math.PI);
const DIRECTION_COUNT =
  MULTI_SCATTERING_DIRECTIONS_PER_SIDE * MULTI_SCATTERING_DIRECTIONS_PER_SIDE;
const SKY_VIEW_SAMPLE_OFFSET = 0.3;
const MIN_HORIZONTAL_LENGTH = 1e-5;
const SKY_READBACK_INTERVAL_MS = 250;
const AERIAL_PERSPECTIVE_SIZE = 32;
const AERIAL_PERSPECTIVE_LAST_SLICE = AERIAL_PERSPECTIVE_SIZE - 1;
const AERIAL_PERSPECTIVE_WORKGROUP_SIZE = 64;

type LutState = {
  hazeGrowth: number;
  rayleighScale: number;
  mieScale: number;
  cameraRadius: number;
  sunDirection: Vector3;
};

export class AtmospherePass {
  private renderer: WebGPURenderer;
  private environment: Environment;
  private transmittanceTarget = createLutTarget(
    TRANSMITTANCE_WIDTH,
    TRANSMITTANCE_HEIGHT,
  );
  private multiScatteringTarget = createLutTarget(
    MULTI_SCATTERING_SIZE,
    MULTI_SCATTERING_SIZE,
  );
  private skyViewTarget = createLutTarget(SKY_VIEW_WIDTH, SKY_VIEW_HEIGHT);
  private aerialPerspectiveVolume = new Storage3DTexture(
    AERIAL_PERSPECTIVE_SIZE,
    AERIAL_PERSPECTIVE_SIZE,
    AERIAL_PERSPECTIVE_SIZE,
  );
  private aerialPerspectiveSettings = { isEnabled: true };
  private uAerialPerspectiveDensity = uniform(1);
  private uIsAerialPerspectiveEnabled = uniform(false);
  private uAerialPerspectiveFar = uniform(1);
  private uProjectionInverse = uniform(new Matrix4());
  private uCameraWorld = uniform(new Matrix4());
  private computeAerialPerspective;
  private transmittanceQuad: QuadMesh;
  private multiScatteringQuad: QuadMesh;
  private skyViewQuad: QuadMesh;
  readonly sunTransmittance = new Vector3();
  readonly skyLight: SkyLight = {
    zenithIrradiance: new Vector3(),
  };
  private mediumScales: MediumScales = { rayleigh: 1, mie: 1 };
  private isReadingSky = false;
  private lastSkyReadTime = -Infinity;
  private rendered: LutState = {
    hazeGrowth: -1,
    rayleighScale: -1,
    mieScale: -1,
    cameraRadius: -1,
    sunDirection: new Vector3(),
  };

  constructor(renderer: WebGPURenderer, environment: Environment) {
    this.renderer = renderer;
    this.environment = environment;
    this.transmittanceTarget.texture.name = "atmosphereTransmittance";
    this.multiScatteringTarget.texture.name = "atmosphereMultiScattering";
    this.skyViewTarget.texture.name = "atmosphereSkyView";
    this.aerialPerspectiveVolume.name = "Atmosphere aerial perspective";
    this.aerialPerspectiveVolume.type = HalfFloatType;
    this.computeAerialPerspective = Fn(this.writeAerialPerspective)().compute(
      AERIAL_PERSPECTIVE_SIZE * AERIAL_PERSPECTIVE_SIZE,
      [AERIAL_PERSPECTIVE_WORKGROUP_SIZE],
    );
    this.computeAerialPerspective.name = "Atmosphere aerial perspective";
    this.transmittanceQuad = createLutQuad(
      "Atmosphere transmittance",
      Fn(this.renderTransmittance)(),
    );
    this.multiScatteringQuad = createLutQuad(
      "Atmosphere multiple scattering",
      Fn(this.renderMultiScattering)(),
    );
    this.skyViewQuad = createLutQuad(
      "Atmosphere sky view",
      Fn(this.renderSkyView)(),
    );
  }

  render(viewCamera: PerspectiveCamera, isPlayerCamera: boolean) {
    const { rendered, environment } = this;
    const altitude = viewCamera.position.y / METERS_PER_KILOMETER;
    const clampedAltitude = Math.max(
      altitude,
      MIN_CAMERA_ALTITUDE_IN_KILOMETERS,
    );
    const cameraRadius = GROUND_RADIUS + clampedAltitude;
    uniforms.uCameraRadius.value = cameraRadius;
    uniforms.uSunDirection.value.copy(environment.sunDirection);
    uniforms.uHazeGrowth.value = environment.hazeGrowth;

    const hasMediumChanged =
      rendered.hazeGrowth !== uniforms.uHazeGrowth.value ||
      rendered.rayleighScale !== uniforms.uRayleighScale.value ||
      rendered.mieScale !== uniforms.uMieScale.value;
    const altitudeChange = Math.abs(rendered.cameraRadius - cameraRadius);
    const hasCameraMoved = altitudeChange > MIN_ALTITUDE_CHANGE_IN_KILOMETERS;
    const hasSunMoved = !rendered.sunDirection.equals(environment.sunDirection);
    if (hasMediumChanged) {
      this.renderLut(this.transmittanceQuad, this.transmittanceTarget);
      this.renderLut(this.multiScatteringQuad, this.multiScatteringTarget);
      rendered.hazeGrowth = uniforms.uHazeGrowth.value;
      rendered.rayleighScale = uniforms.uRayleighScale.value;
      rendered.mieScale = uniforms.uMieScale.value;
    }
    this.updateSunTransmittance(cameraRadius);
    const isSkyStale = hasMediumChanged || hasCameraMoved || hasSunMoved;
    if (isSkyStale) {
      this.renderLut(this.skyViewQuad, this.skyViewTarget);
      rendered.cameraRadius = cameraRadius;
      rendered.sunDirection.copy(environment.sunDirection);
    }
    this.readSkyLight(cameraRadius);
    this.uIsAerialPerspectiveEnabled.value =
      isPlayerCamera && this.aerialPerspectiveSettings.isEnabled;
    if (!this.uIsAerialPerspectiveEnabled.value) return;
    viewCamera.updateWorldMatrix(true, false);
    this.uAerialPerspectiveFar.value = viewCamera.far;
    this.uProjectionInverse.value.copy(viewCamera.projectionMatrixInverse);
    this.uCameraWorld.value.copy(viewCamera.matrixWorld);
    this.renderer.compute(this.computeAerialPerspective);
  }

  applySceneAerialPerspective(color: Node<"vec4">, depth: Node<"float">) {
    const position = getViewPosition(screenUV, depth, this.uProjectionInverse);
    const surfaceDepth = select(
      depth.lessThan(1),
      position.z.negate(),
      float(0),
    );
    return vec4(this.applyAerialPerspective(color.rgb, surfaceDepth), color.a);
  }

  applyAerialPerspective(color: Node<"vec3">, viewDepth: Node<"float">) {
    const depthShare = viewDepth.div(this.uAerialPerspectiveFar).clamp();
    const slice = sqrt(depthShare).mul(AERIAL_PERSPECTIVE_LAST_SLICE);
    const volumeZ = slice.add(0.5).div(AERIAL_PERSPECTIVE_SIZE);
    const aerialPerspective = texture3D(
      this.aerialPerspectiveVolume,
      vec3(screenUV, volumeZ),
      0,
    );
    const transmittance = float(1).sub(aerialPerspective.a);
    const hazed = color.mul(transmittance).add(aerialPerspective.rgb);
    return select(this.uIsAerialPerspectiveEnabled, hazed, color);
  }

  debugAerialPerspective(folder: DebugFolder) {
    const aerialPerspective = folder.addFolder({
      title: "Aerial perspective",
      expanded: false,
    });
    aerialPerspective.addBinding(this.aerialPerspectiveSettings, "isEnabled", {
      label: "Enabled",
    });
    aerialPerspective.addBinding(this.uAerialPerspectiveDensity, "value", {
      label: "Density",
      min: 0,
      max: 100,
      step: 0.1,
    });
  }

  createSkyViewSnapshot() {
    const snapshot = this.skyViewTarget.clone();
    snapshot.texture.name = "Sky view snapshot";
    this.renderer.initRenderTarget(snapshot);
    return snapshot;
  }

  captureSkyView(snapshot: RenderTarget) {
    this.renderer.copyTextureToTexture(
      this.skyViewTarget.texture,
      snapshot.texture,
    );
    return this.rendered.cameraRadius;
  }

  sampleSkyView(
    direction: Node<"vec3">,
    snapshot: RenderTarget,
    sunDirection: Node<"vec3">,
    cameraRadius: Node<"float">,
  ) {
    const elevation = asin(direction.y.clamp(-1, 1));
    const horizonDip = computeHorizonDip(cameraRadius);
    const v = computeSkyViewV(elevation, horizonDip);
    const viewHorizontal = direction.xz;
    const sunHorizontal = sunDirection.xz;
    const viewLength = viewHorizontal.length().max(MIN_HORIZONTAL_LENGTH);
    const sunLength = sunHorizontal.length().max(MIN_HORIZONTAL_LENGTH);
    const horizontalDot = viewHorizontal.dot(sunHorizontal);
    const lengths = viewLength.mul(sunLength);
    const azimuthCos = horizontalDot.div(lengths).clamp(-1, 1);
    const u = acos(azimuthCos).div(PI);
    const skyView = texture(snapshot.texture, vec2(u, v), 0);
    return skyView.rgb;
  }

  sunTransmittanceAtHeight(heightInMeters: number, target: Vector3) {
    const radius = GROUND_RADIUS + heightInMeters / METERS_PER_KILOMETER;
    computeSunTransmittance(
      radius,
      this.environment.sunDirection.y,
      this.mediumScales,
      target,
    );
  }

  debugAtmosphere(folder: DebugFolder) {
    const atmosphere = folder.addFolder({
      title: "Atmosphere",
      expanded: false,
    });
    atmosphere.addBinding(uniforms.uRayleighScale, "value", {
      label: "Rayleigh",
      min: 0,
      max: 4,
      step: 0.01,
    });
    atmosphere.addBinding(uniforms.uMieScale, "value", {
      label: "Mie",
      min: 0,
      max: 40,
      step: 0.01,
    });
  }

  private updateSunTransmittance(cameraRadius: number) {
    const { mediumScales } = this;
    mediumScales.rayleigh = uniforms.uRayleighScale.value;
    mediumScales.mie = uniforms.uHazeGrowth.value * uniforms.uMieScale.value;
    const sunCosZenith = this.environment.sunDirection.y;
    computeSunTransmittance(
      cameraRadius,
      sunCosZenith,
      mediumScales,
      this.sunTransmittance,
    );
  }

  private readSkyLight(cameraRadius: number) {
    const now = performance.now();
    const isDue = now - this.lastSkyReadTime >= SKY_READBACK_INTERVAL_MS;
    if (this.isReadingSky || !isDue) return;
    this.isReadingSky = true;
    this.lastSkyReadTime = now;
    const horizonDip = Math.acos(GROUND_RADIUS / cameraRadius);
    void this.renderer
      .readRenderTargetPixelsAsync(
        this.skyViewTarget,
        0,
        0,
        SKY_VIEW_WIDTH,
        SKY_VIEW_HEIGHT,
      )
      .then((pixels) => {
        if (!(pixels instanceof Uint16Array)) return;
        integrateSkyLight(
          pixels,
          SKY_VIEW_WIDTH,
          SKY_VIEW_HEIGHT,
          horizonDip,
          this.skyLight,
        );
      })
      .finally(() => {
        this.isReadingSky = false;
      });
  }

  private sampleTransmittance(radius: Node<"float">, cosZenith: Node<"float">) {
    const uv = computeTransmittanceUv(radius, cosZenith);
    return texture(this.transmittanceTarget.texture, uv).level(float(0)).rgb;
  }

  private sampleMultiScattering(
    radius: Node<"float">,
    sunCosZenith: Node<"float">,
  ) {
    const uv = computeMultiScatteringUv(radius, sunCosZenith);
    return texture(this.multiScatteringTarget.texture, uv).level(float(0)).rgb;
  }

  private sampleSunLight(radius: Node<"float">, sunCosZenith: Node<"float">) {
    const transmittance = this.sampleTransmittance(radius, sunCosZenith);
    const shadow = computePlanetShadow(radius, sunCosZenith);
    return transmittance.mul(shadow);
  }

  private sampleScatteredLight(
    radius: Node<"float">,
    sunCosZenith: Node<"float">,
    rayleighPhase: Node<"float">,
    miePhase: Node<"float">,
    sunThroughClouds: Node<"float">,
  ) {
    const rayleigh = computeRayleighScattering(radius);
    const mie = computeMieScattering(radius);
    const sunLight = this.sampleSunLight(radius, sunCosZenith);
    const multiScattering = this.sampleMultiScattering(radius, sunCosZenith);
    const rayleighLight = rayleigh.mul(rayleighPhase);
    const mieLight = mie.mul(miePhase);
    const singleScattering = rayleighLight
      .add(mieLight)
      .mul(sunLight)
      .mul(sunThroughClouds);
    const multipleScattering = rayleigh.add(mie).mul(multiScattering);
    return singleScattering.add(multipleScattering);
  }

  private writeAerialPerspective = () => {
    const { uCameraRadius, uSunDirection } = uniforms;
    const x = instanceIndex.mod(AERIAL_PERSPECTIVE_SIZE);
    const y = instanceIndex.div(AERIAL_PERSPECTIVE_SIZE);
    const uv = vec2(x, y).add(0.5).div(AERIAL_PERSPECTIVE_SIZE);
    const viewDirection = getViewPosition(
      uv,
      float(0.5),
      this.uProjectionInverse,
    )
      .normalize()
      .toVar();
    const direction = this.uCameraWorld
      .mul(vec4(viewDirection, 0))
      .xyz.normalize()
      .toVar();
    const viewSunCos = direction.dot(uSunDirection).clamp(-1, 1).toVar();
    const rayleighPhase = computeRayleighPhase(viewSunCos).toVar();
    const miePhase = computeMiePhase(viewSunCos).toVar();
    const rayLength = this.uAerialPerspectiveFar
      .div(viewDirection.z.negate())
      .div(METERS_PER_KILOMETER)
      .toVar();
    const light = vec3(0).toVar();
    const throughput = vec3(1).toVar();
    const previousDistance = float(0).toVar();
    const volume = storageTexture3D(this.aerialPerspectiveVolume).toWriteOnly();
    volume.store(uvec3(x, y, 0), vec4(0));

    Loop({ type: "uint", start: 1, end: AERIAL_PERSPECTIVE_SIZE }, ({ i }) => {
      const depthShare = float(i).div(AERIAL_PERSPECTIVE_LAST_SLICE);
      const distance = depthShare.mul(depthShare).mul(rayLength).toVar();
      const stepLength = distance.sub(previousDistance).toVar();
      const sampleDistance = previousDistance.add(stepLength.mul(0.5)).toVar();
      // the level contains air below the planet model's nominal sea level
      const radius = computeRadiusAlongRay(
        uCameraRadius,
        direction.y,
        sampleDistance,
      )
        .max(GROUND_RADIUS)
        .toVar();
      const sampleSunCos = computeSunCosZenithAlongRay(
        uCameraRadius,
        uSunDirection.y,
        viewSunCos,
        sampleDistance,
        radius,
      );
      const extinction = computeExtinction(radius).mul(
        this.uAerialPerspectiveDensity,
      );
      const stepTransmittance = exp(extinction.mul(stepLength).negate());
      const inScattered = this.sampleScatteredLight(
        radius,
        sampleSunCos,
        rayleighPhase,
        miePhase,
        this.environment.uSunThroughClouds,
      ).mul(this.uAerialPerspectiveDensity);
      light.addAssign(
        throughput.mul(
          integrateStep(inScattered, extinction, stepTransmittance),
        ),
      );
      throughput.mulAssign(stepTransmittance);
      const opacity = float(1).sub(throughput.dot(vec3(1 / 3)));
      volume.store(uvec3(x, y, i), vec4(light.mul(SUN_ILLUMINANCE), opacity));
      previousDistance.assign(distance);
    });
  };

  private renderLut(quad: QuadMesh, target: RenderTarget) {
    const { renderer } = this;
    const previousTarget = renderer.getRenderTarget();
    renderer.setRenderTarget(target);
    quad.render(renderer);
    renderer.setRenderTarget(previousTarget);
  }

  private renderTransmittance = () => {
    const ray = computeTransmittanceRay(screenUV);
    const radius = ray.x;
    const cosZenith = ray.y;
    const distance = computeDistanceToTop(radius, cosZenith);
    const stepLength = distance.div(TRANSMITTANCE_STEPS);
    const opticalDepth = vec3(0).toVar();
    Loop(TRANSMITTANCE_STEPS, ({ i }) => {
      const sampleDistance = float(i).add(0.5).mul(stepLength);
      const sampleRadius = computeRadiusAlongRay(
        radius,
        cosZenith,
        sampleDistance,
      );
      const extinction = computeExtinction(sampleRadius);
      opticalDepth.addAssign(extinction.mul(stepLength));
    });
    const transmittance = exp(opticalDepth.negate());
    return vec4(transmittance, 1);
  };

  private renderMultiScattering = () => {
    const point = computeMultiScatteringPoint(screenUV);
    const radius = point.x;
    const sunCosZenith = point.y;
    const sunCosSquared = sunCosZenith.mul(sunCosZenith);
    const sunSinZenith = sqrt(float(1).sub(sunCosSquared));
    const secondOrder = vec3(0).toVar();
    const transfer = vec3(0).toVar();
    Loop(
      { type: "int", start: 0, end: MULTI_SCATTERING_DIRECTIONS_PER_SIDE },
      { type: "int", start: 0, end: MULTI_SCATTERING_DIRECTIONS_PER_SIDE },
      ({ i, j }) => {
        const azimuthShare = float(i)
          .add(0.5)
          .div(MULTI_SCATTERING_DIRECTIONS_PER_SIDE);
        const heightShare = float(j)
          .add(0.5)
          .div(MULTI_SCATTERING_DIRECTIONS_PER_SIDE);
        // pinned before the step loop, whose own counter shadows i
        const cosZenith = float(1).sub(heightShare.mul(2)).toVar();
        const cosZenithSquared = cosZenith.mul(cosZenith);
        const sinZenith = sqrt(float(1).sub(cosZenithSquared));
        const azimuth = azimuthShare.mul(PI).mul(2);
        const sideways = sinZenith.mul(cos(azimuth)).mul(sunSinZenith);
        const viewSunCos = sideways.add(cosZenith.mul(sunCosZenith)).toVar();
        this.accumulateSecondOrder(
          radius,
          cosZenith,
          sunCosZenith,
          viewSunCos,
          secondOrder,
          transfer,
        );
      },
    );
    const meanSecondOrder = secondOrder.div(DIRECTION_COUNT);
    const meanTransfer = transfer.div(DIRECTION_COUNT);
    const infiniteOrders = vec3(1).div(vec3(1).sub(meanTransfer));
    return vec4(meanSecondOrder.mul(infiniteOrders), 1);
  };

  private accumulateSecondOrder(
    radius: Node<"float">,
    cosZenith: Node<"float">,
    sunCosZenith: Node<"float">,
    viewSunCos: Node<"float">,
    secondOrder: Node<"vec3">,
    transfer: Node<"vec3">,
  ) {
    const groundDistance = computeDistanceToGround(radius, cosZenith);
    const topDistance = computeDistanceToTop(radius, cosZenith);
    const isGroundHit = groundDistance.greaterThanEqual(0);
    const rayLength = select(isGroundHit, groundDistance, topDistance);
    const stepLength = rayLength.div(MULTI_SCATTERING_STEPS);
    const throughput = vec3(1).toVar();
    Loop(MULTI_SCATTERING_STEPS, ({ i }) => {
      const sampleDistance = float(i).add(0.5).mul(stepLength);
      const sampleRadius = computeRadiusAlongRay(
        radius,
        cosZenith,
        sampleDistance,
      );
      const sampleSunCos = computeSunCosZenithAlongRay(
        radius,
        sunCosZenith,
        viewSunCos,
        sampleDistance,
        sampleRadius,
      );
      const rayleigh = computeRayleighScattering(sampleRadius);
      const mie = computeMieScattering(sampleRadius);
      const scattering = rayleigh.add(mie);
      const extinction = computeExtinction(sampleRadius);
      const stepTransmittance = exp(extinction.mul(stepLength).negate());
      const sunLight = this.sampleSunLight(sampleRadius, sampleSunCos);
      const inScattered = scattering.mul(sunLight).mul(ISOTROPIC_PHASE);
      const lightGain = integrateStep(
        inScattered,
        extinction,
        stepTransmittance,
      );
      const transferGain = integrateStep(
        scattering,
        extinction,
        stepTransmittance,
      );
      secondOrder.addAssign(throughput.mul(lightGain));
      transfer.addAssign(throughput.mul(transferGain));
      throughput.mulAssign(stepTransmittance);
    });
    If(isGroundHit, () => {
      const groundSunCos = computeSunCosZenithAlongRay(
        radius,
        sunCosZenith,
        viewSunCos,
        rayLength,
        float(GROUND_RADIUS),
      );
      const groundSun = this.sampleSunLight(float(GROUND_RADIUS), groundSunCos);
      const groundFacing = groundSunCos.max(0);
      const groundBounce = groundSun
        .mul(groundFacing)
        .mul(GROUND_ALBEDO / Math.PI);
      secondOrder.addAssign(throughput.mul(groundBounce));
    });
  }

  private renderSkyView = () => {
    const { uSunDirection, uCameraRadius } = uniforms;
    const radius = uCameraRadius;
    const horizonDip = computeHorizonDip(radius);
    const elevation = computeSkyViewElevation(screenUV.y, horizonDip);
    const azimuth = screenUV.x.mul(PI);
    const cosZenith = sin(elevation);
    const cosElevation = cos(elevation);
    const sunCosZenith = uSunDirection.y;
    const sunCosSquared = sunCosZenith.mul(sunCosZenith);
    const sunSinZenith = sqrt(float(1).sub(sunCosSquared));
    const sideways = cosElevation.mul(cos(azimuth)).mul(sunSinZenith);
    const viewSunCos = sideways.add(cosZenith.mul(sunCosZenith));
    const rayleighPhase = computeRayleighPhase(viewSunCos);
    const miePhase = computeMiePhase(viewSunCos);

    const groundDistance = computeDistanceToGround(radius, cosZenith);
    const topDistance = computeDistanceToTop(radius, cosZenith);
    const isGroundHit = groundDistance.greaterThanEqual(0);
    const rayLength = select(isGroundHit, groundDistance, topDistance);
    const light = vec3(0).toVar();
    const throughput = vec3(1).toVar();
    Loop(SKY_VIEW_STEPS, ({ i }) => {
      const startShare = float(i).div(SKY_VIEW_STEPS);
      const endShare = float(i).add(1).div(SKY_VIEW_STEPS);
      const startDistance = startShare.mul(startShare).mul(rayLength);
      const endDistance = endShare.mul(endShare).mul(rayLength);
      const stepLength = endDistance.sub(startDistance);
      const sampleDistance = startDistance.add(
        stepLength.mul(SKY_VIEW_SAMPLE_OFFSET),
      );
      const sampleRadius = computeRadiusAlongRay(
        radius,
        cosZenith,
        sampleDistance,
      );
      const sampleSunCos = computeSunCosZenithAlongRay(
        radius,
        sunCosZenith,
        viewSunCos,
        sampleDistance,
        sampleRadius,
      );
      const extinction = computeExtinction(sampleRadius);
      const stepTransmittance = exp(extinction.mul(stepLength).negate());
      const inScattered = this.sampleScatteredLight(
        sampleRadius,
        sampleSunCos,
        rayleighPhase,
        miePhase,
        float(1),
      );
      const lightGain = integrateStep(
        inScattered,
        extinction,
        stepTransmittance,
      );
      light.addAssign(throughput.mul(lightGain));
      throughput.mulAssign(stepTransmittance);
    });
    return vec4(light, 1);
  };
}

const createLutTarget = (width: number, height: number) =>
  new RenderTarget(width, height, {
    type: HalfFloatType,
    depthBuffer: false,
  });

const createLutQuad = (name: string, fragmentNode: Node<"vec4">) => {
  const material = new NodeMaterial();
  material.name = name;
  material.fragmentNode = fragmentNode;
  const quad = new QuadMesh(material);
  quad.name = name;
  return quad;
};

// hillaire's analytic integral of in-scattered light across one step
const integrateStep = (
  inScattered: Node<"vec3">,
  extinction: Node<"vec3">,
  stepTransmittance: Node<"vec3">,
) => {
  const attenuated = inScattered.mul(stepTransmittance);
  // zero extinction also means zero scattering in that channel
  const denominator = extinction.add(step(extinction, vec3(0)));
  return inScattered.sub(attenuated).div(denominator);
};
