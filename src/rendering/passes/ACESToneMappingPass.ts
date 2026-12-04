import { ACESFilmicToneMapping, NoToneMapping } from "three";
import type { Node } from "three/webgpu";
import {
  Fn,
  mix,
  renderOutput,
  toneMapping,
  toneMappingExposure,
  uniform,
  vec3,
} from "three/tsl";

const LUMINANCE_WEIGHTS = vec3(0.2126, 0.7152, 0.0722);

export class ACESToneMappingPass {
  readonly saturation = uniform(1);

  private toneMap = Fn<[color: Node<"vec4">], Node<"vec3">>(([color]) => {
    const toneMapped = toneMapping(
      ACESFilmicToneMapping,
      toneMappingExposure,
      color,
    ).rgb;
    const luminance = toneMapped.dot(LUMINANCE_WEIGHTS);
    return mix(vec3(luminance), toneMapped, this.saturation);
  });

  apply(color: Node<"vec4">) {
    return renderOutput(this.toneMap(color), NoToneMapping);
  }
}
