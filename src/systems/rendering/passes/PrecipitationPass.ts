import type { Camera, Scene } from "three";
import {
  NodeFrame,
  type Node,
  type PassNode,
  type Renderer,
  type TextureNode,
  type WebGPURenderer,
} from "three/webgpu";
import { float, pass, screenUV, texture, uniform, vec4 } from "three/tsl";

export class PrecipitationPass {
  private passNode: PassNode;
  private precipitation: TextureNode;
  private frame = new NodeFrame();
  private uIsVisible = uniform(0);

  constructor(
    renderer: WebGPURenderer,
    private scene: Scene,
    camera: Camera,
  ) {
    this.passNode = pass(scene, camera, { samples: 0, depthBuffer: false });
    this.passNode.name = "Precipitation";
    this.precipitation = texture(this.passNode.getTexture("output"));
    this.frame.renderer = renderer;
  }

  setCamera(camera: Camera) {
    this.passNode.camera = camera;
    this.passNode.needsUpdate = true;
  }

  apply(sceneColor: Node<"vec4">) {
    const precipitation = this.precipitation.sample(screenUV);
    const coverage = precipitation.a.mul(this.uIsVisible);
    const light = precipitation.rgb.mul(this.uIsVisible);
    const transmittance = float(1).sub(coverage);
    const transmitted = sceneColor.rgb.mul(transmittance);
    const composited = transmitted.add(light);
    return vec4(composited, sceneColor.a);
  }

  compileAsync(renderer: Renderer) {
    return this.passNode.compileAsync(renderer);
  }

  render() {
    const isVisible = this.scene.children.some((object) => object.visible);
    this.uIsVisible.value = isVisible ? 1 : 0;
    if (!isVisible) return;
    this.passNode.updateBefore(this.frame);
  }
}
