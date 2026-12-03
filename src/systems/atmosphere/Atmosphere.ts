import { Vector3, type Texture } from "three";
import {
  cameraPosition,
  float,
  Fn,
  mix,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import type { Node, WebGPURenderer } from "three/webgpu";
import type { DebugPanel } from "../debug/DebugPanel";
import type { Lighting } from "../lighting/Lighting";
import { TimeOfDay } from "../time/TimeOfDay";
import { addAtmosphereTimeBindings } from "./atmosphereDebug";
import { CloudLayer } from "./CloudLayer";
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

type SkyRay = [origin: Node<"vec3">, direction: Node<"vec3">];

export class Atmosphere {
  private readonly clock = new TimeOfDay();
  private readonly sun = uniform(new Vector3(0, 1, 0));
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
  private refreshTimeControl: VoidFunction;
  private lastHour = Number.NaN;
  private clockEditRevision = 0;
  private hasRenderedStaticLuts = false;

  constructor(
    private readonly renderer: WebGPURenderer,
    noiseAtlas: Texture,
    private readonly lighting: Lighting,
    debugPanel: DebugPanel,
  ) {
    this.clouds = new CloudLayer(noiseAtlas, debugPanel);
    this.refreshTimeControl = addAtmosphereTimeBindings(
      debugPanel,
      this.clock,
      this.syncSunFromClock,
    );
    this.lighting.setSkyBackground(
      vec4(this.sampleBackground(cameraPosition, positionLocal), 1),
    );
    this.update(0);
  }

  update(delta: number) {
    this.clock.advance(delta);
    this.clouds.update(delta);
    this.syncSun();
  }

  get clockRevision() {
    return this.clockEditRevision;
  }

  private syncSunFromClock = () => {
    if (this.clock.hour === this.lastHour) return;
    this.clockEditRevision++;
    this.syncSun();
  };

  private syncSun = () => {
    const { hour } = this.clock;
    if (hour === this.lastHour) return;
    this.lastHour = hour;
    computeSolarDirections(hour, this.sun.value, this.moon.value);
    this.skyView.setSunElevation(Math.asin(this.sun.value.y));
    this.lighting.applyAtmosphere(this.sun.value);
    this.refreshTimeControl();
  };

  renderLuts() {
    if (!this.hasRenderedStaticLuts) {
      this.transmittance.render(this.renderer);
      this.multipleScattering.render(this.renderer);
      this.hasRenderedStaticLuts = true;
    }

    this.skyView.render(this.renderer);
  }

  cloudVisibility = Fn<[position: Node<"vec3">], Node<"float">>(([position]) =>
    this.clouds.visibility(position, this.sun),
  );

  private sampleBackground = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.sun.y)
      .toVar();
    return this.composeSky(
      origin,
      ray,
      sunTint,
      solarDisk(ray, this.sun, sunTint),
    );
  });

  sampleReflection = Fn<SkyRay, Node<"vec3">>(([origin, direction]) => {
    const ray = direction.normalize().toVar();
    const sunTint = this.transmittance
      .sample(float(OBSERVER_ALTITUDE), this.sun.y)
      .toVar();
    return this.composeSky(origin, ray, sunTint, vec3(0));
  });

  private composeSky = Fn<
    [...SkyRay, sunTint: Node<"vec3">, diskRadiance: Node<"vec3">],
    Node<"vec3">
  >(([origin, ray, sunTint, diskRadiance]) => {
    const { sun, moon, transmittance } = this;
    const cloudTint = transmittance.sample(float(1.3), sun.y);
    const upperSky = this.skyView
      .sample(ray, sun)
      .add(nightSky(ray, sun))
      .add(solarHalo(ray, sun, sunTint))
      .add(lunarLight(ray, moon, sun))
      .add(diskRadiance);

    const groundShare = float(1).sub(smoothstep(-0.15, 0.015, ray.y));
    const background = mix(
      upperSky,
      lowerHemisphere(sun, sunTint),
      groundShare,
    );
    const cloud = this.clouds.sample(origin, ray, sun, cloudTint).toVar();
    return mix(background, cloud.rgb, cloud.a);
  });
}
