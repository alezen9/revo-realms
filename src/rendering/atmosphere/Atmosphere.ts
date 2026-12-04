import {
  BackSide,
  Color,
  DirectionalLight,
  HemisphereLight,
  MathUtils,
  Mesh,
  SphereGeometry,
  Vector2,
  Vector3,
  type Texture,
} from "three";
import {
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  float,
  Fn,
  mix,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { NodeMaterial, type Node, type WebGPURenderer } from "three/webgpu";
import type { DebugPanel } from "../../tooling/debug/DebugPanel";
import type { EventBus } from "../../app/EventBus";
import type { Stage } from "../scene/Stage";
import { TimeOfDay } from "../../app/TimeOfDay";
import {
  addAtmosphereExposureBindings,
  addAtmosphereTimeBindings,
} from "./atmosphereDebug";
import {
  createLightingState,
  getExposureStops,
  sampleLighting,
} from "./atmosphereLighting";
import { CloudLayer } from "./CloudLayer";
import { SceneFog } from "./SceneFog";
import { computeSolarDirections } from "./SolarOrbit";
import { OBSERVER_ALTITUDE } from "./luts/atmosphereMedium";
import { MultipleScatteringLut } from "./luts/MultipleScatteringLut";
import { SkyViewLut } from "./luts/SkyViewLut";
import { TransmittanceLut } from "./luts/TransmittanceLut";
import {
  lowerHemisphere,
  lunarLight,
  nightSky,
  solarDisk,
  solarHalo,
} from "./skyColor";

const SUN_LIGHT_DISTANCE = 15;
const EXPOSURE_ADAPTATION_SECONDS = 0.6;

type SkyRay = [origin: Node<"vec3">, direction: Node<"vec3">];

export class Atmosphere {
  readonly sunDirection = uniform(new Vector3(0, 1, 0));
  readonly sunDirectionXZ = uniform(new Vector2());
  readonly sunColor = uniform(new Color());
  readonly sunIntensity = uniform(0);
  readonly sunRadiance = uniform(new Color());

  private readonly skyAmbientColor = uniform(new Color());
  private readonly groundAmbientColor = uniform(new Color());
  private readonly ambientIntensity = uniform(0);
  private readonly clock = new TimeOfDay();
  private readonly lightingState = createLightingState();
  private readonly horizonFogColor = uniform(this.lightingState.fogColor);
  private readonly sunlight = new DirectionalLight();
  private readonly hemisphere = new HemisphereLight();
  private readonly fog: SceneFog;
  private readonly sky: Mesh<SphereGeometry, NodeMaterial>;
  private readonly moon = uniform(new Vector3(0, -1, 0));
  private readonly transmittance = new TransmittanceLut();
  private readonly multipleScattering = new MultipleScatteringLut(
    this.transmittance,
  );
  private readonly skyView = new SkyViewLut(
    this.transmittance,
    this.multipleScattering,
  );
  private readonly clouds: CloudLayer;
  private readonly exposureSettings = { compensation: 0, current: 2 };
  private exposureStops = 1;
  private baselineExposureStops = 1;
  private refreshTimeControl?: VoidFunction;
  private lastHour = Number.NaN;
  private clockEditRevision = 0;
  private hasRenderedStaticLuts = false;

  constructor(
    private readonly renderer: WebGPURenderer,
    noiseAtlas: Texture,
    stage: Stage,
    debugPanel: DebugPanel | undefined,
    eventBus: EventBus,
  ) {
    stage.mainScene.add(this.sunlight, this.hemisphere);
    this.fog = new SceneFog(stage, eventBus);
    this.clouds = new CloudLayer(noiseAtlas, debugPanel);
    if (debugPanel) {
      this.refreshTimeControl = addAtmosphereTimeBindings(
        debugPanel,
        this.clock,
        this.syncSunFromClock,
      );
      addAtmosphereExposureBindings(
        debugPanel,
        this.exposureSettings,
        this.snapExposure,
      );
    }
    this.sky = this.createSky();
    stage.mainScene.add(this.sky);
    this.update(0);
    this.snapExposure();
  }

  private createSky() {
    const projection = cameraProjectionMatrix;
    const isOrthographic = projection.mul(vec4(0, 0, 0, 1)).w.equal(1);
    const orthoScale = float(3).div(projection.mul(vec4(0, 1, 0, 0)).y);
    const direction = isOrthographic.select(
      positionLocal.mul(orthoScale),
      positionLocal,
    );
    const view = cameraViewMatrix.mul(vec4(direction, 0));
    const clip = projection.mul(vec4(view.xyz, 1));
    const material = new NodeMaterial();
    material.side = BackSide;
    material.depthWrite = false;
    material.allowOverride = false;
    material.fog = false;
    material.vertexNode = clip.setZ(
      this.renderer.reversedDepthBuffer ? 0 : clip.w,
    );
    material.colorNode = vec4(
      this.sampleBackground(cameraPosition, positionLocal),
      1,
    );

    const sky = new Mesh(new SphereGeometry(1, 32, 32), material);
    sky.name = "Sky";
    sky.frustumCulled = false;
    sky.renderOrder = Infinity;
    return sky;
  }

  update(delta: number) {
    this.clock.advance(delta);
    this.clouds.update(delta);
    this.syncSun();
    this.syncExposure(1 - Math.exp(-delta / EXPOSURE_ADAPTATION_SECONDS));
  }

  get clockRevision() {
    return this.clockEditRevision;
  }

  get exposure() {
    return this.exposureSettings.current;
  }

  get fogTransmittance() {
    return this.fog.transmittance;
  }

  dispose() {
    this.fog.dispose();
    this.sky.removeFromParent();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sunlight.removeFromParent();
    this.hemisphere.removeFromParent();
    this.skyView.dispose();
    this.multipleScattering.dispose();
    this.transmittance.dispose();
  }

  isSunLight(light: unknown) {
    return light === this.sunlight;
  }

  private syncSunFromClock = () => {
    if (this.clock.hour === this.lastHour) return;
    this.clockEditRevision++;
    this.syncSun();
    this.snapExposure();
  };

  private snapExposure = () => this.syncExposure(1);

  private syncExposure(blend: number) {
    const targetStops =
      this.baselineExposureStops + this.exposureSettings.compensation;
    if (this.exposureStops === targetStops) return;
    this.exposureStops = MathUtils.lerp(this.exposureStops, targetStops, blend);
    this.exposureSettings.current = 2 ** this.exposureStops;
  }

  private syncSun = () => {
    const { hour } = this.clock;
    if (hour === this.lastHour) return;
    this.lastHour = hour;
    const direction = this.sunDirection.value;
    computeSolarDirections(hour, direction, this.moon.value);
    this.sunDirectionXZ.value.set(direction.x, direction.z).normalize();
    this.skyView.setSunElevation(Math.asin(direction.y));
    this.syncLighting(direction);
    this.refreshTimeControl?.();
  };

  private syncLighting(direction: Vector3) {
    const { lightingState, sunlight, hemisphere } = this;
    const daylight = sampleLighting(direction.y, lightingState);
    this.baselineExposureStops = getExposureStops(lightingState, daylight);
    const {
      sunColor,
      sunIntensity,
      skyColor,
      groundColor,
      ambientIntensity,
      fogColor,
    } = lightingState;
    this.sunColor.value.copy(sunColor);
    this.sunIntensity.value = sunIntensity;
    this.sunRadiance.value.copy(sunColor).multiplyScalar(sunIntensity);
    this.skyAmbientColor.value.copy(skyColor);
    this.groundAmbientColor.value.copy(groundColor);
    this.ambientIntensity.value = ambientIntensity;

    sunlight.position.copy(direction).multiplyScalar(SUN_LIGHT_DISTANCE);
    sunlight.color.copy(sunColor);
    sunlight.intensity = sunIntensity;
    hemisphere.color.copy(skyColor);
    hemisphere.groundColor.copy(groundColor);
    hemisphere.intensity = ambientIntensity;
    this.fog.applyColor(fogColor);
  }

  renderLuts() {
    if (!this.hasRenderedStaticLuts) {
      this.transmittance.render(this.renderer);
      this.multipleScattering.render(this.renderer);
      this.hasRenderedStaticLuts = true;
    }

    this.skyView.render(this.renderer);
  }

  readonly ambientLight = Fn<[skyWeight: Node<"float">], Node<"vec3">>(
    ([skyWeight]) =>
      mix(this.groundAmbientColor.rgb, this.skyAmbientColor.rgb, skyWeight).mul(
        this.ambientIntensity,
      ),
  );

  private sunlightRadiance = Fn<[response: Node<"float">], Node<"vec3">>(
    ([response]) => this.sunRadiance.rgb.mul(response),
  );

  sampleLighting(normalWorld: Node<"vec3">) {
    return this.sampleLightingResponse(
      normalWorld.y.mul(0.5).add(0.5),
      normalWorld.dot(this.sunDirection).max(0),
    );
  }

  sampleLightingResponse(
    skyWeight: number | Node<"float">,
    sunResponse: number | Node<"float">,
  ) {
    return {
      ambient: this.ambientLight(skyWeight),
      directSun: this.sunlightRadiance(sunResponse),
    };
  }

  cloudVisibility = Fn<[position: Node<"vec3">], Node<"float">>(([position]) =>
    this.clouds.visibility(position, this.sunDirection),
  );

  private sampleBackground = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.sunDirection.y)
      .toVar();
    return this.composeSky(
      origin,
      ray,
      sunTint,
      solarDisk(ray, this.sunDirection, sunTint),
      this.horizonFogColor.rgb,
    );
  });

  sampleReflection = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.sunDirection.y)
      .toVar();
    return this.composeSky(
      origin,
      ray,
      sunTint,
      vec3(0),
      lowerHemisphere(this.sunDirection, sunTint),
    );
  });

  private composeSky = Fn<
    [
      ...SkyRay,
      sunTint: Node<"vec3">,
      diskRadiance: Node<"vec3">,
      groundRadiance: Node<"vec3">,
    ],
    Node<"vec3">
  >(([origin, ray, sunTint, diskRadiance, groundRadiance]) => {
    const { sunDirection: sun, moon, transmittance } = this;
    const cloudTint = transmittance.sample(float(1.3), sun.y);
    const upperSky = this.skyView
      .sample(ray, sun)
      .add(nightSky(ray, sun))
      .add(solarHalo(ray, sun, sunTint))
      .add(lunarLight(ray, moon, sun))
      .add(diskRadiance);

    const groundShare = float(1).sub(smoothstep(-0.15, 0.015, ray.y));
    const background = mix(upperSky, groundRadiance, groundShare);
    const cloud = this.clouds.sample(origin, ray, sun, cloudTint).toVar();
    return mix(background, cloud.rgb, cloud.a);
  });
}
