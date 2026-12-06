import { ACESFilmicToneMapping, NoToneMapping, type ToneMapping } from "three";
import { NodeMaterial, QuadMesh, type Node } from "three/webgpu";
import {
  Fn,
  mix,
  renderOutput,
  screenUV,
  toneMapping,
  toneMappingExposure,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { eventBus } from "../../events/EventBus";
import type { CompositePass } from "./CompositePass";
import type { BloomPass } from "./BloomPass";
import { renderDevice } from "../RenderDevice";
import { atmosphere } from "../atmosphere/Atmosphere";

const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const SATURATION_LERP_SPEED = 14;

const applySaturation = Fn<
  [color: Node<"vec3">, saturation: Node<"float">],
  Node<"vec4">
>(([color, saturation]) => {
  const luminance = color.dot(LUMINANCE_WEIGHTS);
  const saturated = mix(vec3(luminance), color, saturation).max(0);
  return vec4(saturated, 1);
});

export class OutputPass {
  readonly toneMapped: Node<"vec4">;
  private readonly hdr: Node<"vec4">;
  readonly saturation = uniform(1);
  private readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);
  private saturationTarget = 1;
  private readonly offSlowmoChange: VoidFunction;

  constructor(compositePass: CompositePass, bloomPass: BloomPass) {
    const composite = compositePass.output.sample(screenUV);
    const bloom = bloomPass.output.sample(screenUV);
    this.hdr = composite.add(bloom);
    this.toneMapped = this.toneMapWith(ACESFilmicToneMapping);
    this.material.name = "Output";
    this.quad.name = "Output";
    this.show(this.toneMapped);
    this.offSlowmoChange = eventBus.on(
      "engine-slowmo-change",
      this.onSlowmoChange,
    );
  }

  private onSlowmoChange = (isEnabled: boolean) => {
    this.saturationTarget = 1;
    if (isEnabled) this.saturationTarget = 0;
  };

  update(delta: number) {
    const { saturation } = this;
    if (saturation.value === this.saturationTarget) return;
    const t = 1 - Math.exp(-SATURATION_LERP_SPEED * delta);
    saturation.value += (this.saturationTarget - saturation.value) * t;
  }

  toneMapWith(mapping: ToneMapping) {
    const toneMapped = toneMapping(mapping, toneMappingExposure, this.hdr);
    const saturation = this.saturation.mul(atmosphere.saturation);
    return applySaturation(toneMapped.rgb, saturation);
  }

  show(color: Node<"vec4">) {
    const { outputColorSpace } = renderDevice.renderer;
    this.material.fragmentNode = renderOutput(
      color,
      NoToneMapping,
      outputColorSpace,
    );
    this.material.needsUpdate = true;
  }

  render() {
    this.quad.render(renderDevice.renderer);
  }

  dispose() {
    this.offSlowmoChange();
    this.material.dispose();
  }
}
