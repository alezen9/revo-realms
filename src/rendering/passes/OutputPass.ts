import { ACESFilmicToneMapping, NoToneMapping } from "three";
import { NodeMaterial, QuadMesh, type Node } from "three/webgpu";
import {
  Fn,
  mix,
  renderOutput,
  toneMapping,
  toneMappingExposure,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import { graphics } from "../Graphics";

const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);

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

  constructor(hdr: Node<"vec4">) {
    this.toneMapped = toneMap(hdr, this.saturation);
    this.material.name = "Output";
    this.quad.name = "Output";
    this.show(this.toneMapped);
  }

  show(color: Node<"vec4">) {
    const { outputColorSpace } = graphics.renderer;
    this.material.fragmentNode = renderOutput(
      color,
      NoToneMapping,
      outputColorSpace,
    );
    this.material.needsUpdate = true;
  }

  render() {
    this.quad.render(graphics.renderer);
  }

  dispose() {
    this.material.dispose();
  }
}
