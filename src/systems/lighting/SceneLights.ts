import {
  DirectionalLight,
  HemisphereLight,
  type Object3D,
  type Scene,
  type Vector3,
} from "three";
import type { LightingUniforms } from "./lightingUniforms";

const SUN_DISTANCE = 15;

export class SceneLights {
  private readonly sun = new DirectionalLight();
  private readonly hemisphere = new HemisphereLight();

  constructor(scene: Scene) {
    const { sun, hemisphere } = this;
    scene.add(sun, hemisphere);
  }

  setTarget(target: Object3D) {
    this.sun.target = target;
  }

  syncDirection(incident: Vector3) {
    const { position, target } = this.sun;
    target.getWorldPosition(position).addScaledVector(incident, -SUN_DISTANCE);
  }

  syncColor(uniforms: LightingUniforms) {
    const { sun, hemisphere } = this;
    sun.color.copy(uniforms.uSunColor.value);
    sun.intensity = uniforms.uSunIntensity.value;
    hemisphere.color.copy(uniforms.uHemiSkyColor.value);
    hemisphere.groundColor.copy(uniforms.uHemiGroundColor.value);
    hemisphere.intensity = uniforms.uHemiIntensity.value;
  }
}
