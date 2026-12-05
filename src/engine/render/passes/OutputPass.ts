import { ACESFilmicToneMapping, NoToneMapping } from "three";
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
import { eventBus } from "../../../app/EventBus";
import type { CompositePass } from "./CompositePass";
import type { BloomPass } from "./BloomPass";
import { renderDevice } from "../RenderDevice";

const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);
const SATURATION_LERP_SPEED = 14;

const toneMap = Fn<
  [color: Node<"vec4">, saturation: Node<"float">],
  Node<"vec4">
>(([color, saturation]) => {
  const toneMapped = toneMapping(
    ACESFilmicToneMapping,
    toneMappingExposure,
    color,
  ).rgb;
  const luminance = toneMapped.dot(LUMINANCE_WEIGHTS);
  return vec4(mix(vec3(luminance), toneMapped, saturation), 1);
});

export class OutputPass {
  readonly toneMapped: Node<"vec4">;
  readonly saturation = uniform(1);
  private readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);
  private saturationTarget = 1;
  private readonly offSlowmoChange: VoidFunction;

  constructor(compositePass: CompositePass, bloomPass: BloomPass) {
    const composite = compositePass.output.sample(screenUV);
    const bloom = bloomPass.output.sample(screenUV);
    const hdr = composite.add(bloom);
    this.toneMapped = toneMap(hdr, this.saturation);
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
