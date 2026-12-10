import { FloatType } from "three";
import { NodeMaterial, QuadMesh, RenderTarget, type Node } from "three/webgpu";
import { renderDevice } from "../RenderDevice";

import { SKY_SAMPLE_COUNT, SKY_SAMPLE_OFFSET } from "./atmosphereLighting";

// 0 -> key light transmittance and tint
// 1 -> horizon radiance
// 2 -> cloud visibility
// 3 onward -> sky radiance samples for the SH projection
export const SKY_CAPTURE_TEXELS = SKY_SAMPLE_OFFSET + SKY_SAMPLE_COUNT;
const CAPTURE_INTERVAL_SECONDS = 0.75;

type CaptureListener = (pixels: ArrayLike<number>) => void;

export class SkyCapture {
  private readonly target = new RenderTarget(SKY_CAPTURE_TEXELS, 1, {
    type: FloatType,
    depthBuffer: false,
  });
  private readonly material = new NodeMaterial();
  private readonly quad = new QuadMesh(this.material);
  private secondsSinceCapture = Infinity;
  private isRequested = true;
  private isReading = false;
  private revision = 0;

  constructor(
    color: Node<"vec4">,
    private readonly onCapture: CaptureListener,
  ) {
    this.target.texture.name = "Sky capture";
    this.target.texture.generateMipmaps = false;
    this.material.name = "Sky capture";
    this.material.toneMapped = false;
    this.material.depthTest = false;
    this.material.depthWrite = false;
    this.material.fragmentNode = color;
    this.quad.name = "Sky capture";
  }

  requestCapture() {
    this.isRequested = true;
    this.revision++;
  }

  update(delta: number) {
    this.secondsSinceCapture += delta;
  }

  render() {
    if (this.isReading) return;
    const isDue = this.secondsSinceCapture >= CAPTURE_INTERVAL_SECONDS;
    if (!isDue && !this.isRequested) return;
    void this.capture().catch(this.onReadError);
  }

  warmup() {
    return this.capture();
  }

  private onReadError = (error: unknown) => {
    console.error("Could not read sky lighting", error);
  };

  private async capture() {
    const { renderer } = renderDevice;
    const { revision } = this;
    this.isRequested = false;
    this.secondsSinceCapture = 0;
    this.isReading = true;
    const previousTarget = renderer.getRenderTarget();
    const previousMrt = renderer.getMRT();
    try {
      try {
        renderer.setMRT(null);
        renderer.setRenderTarget(this.target);
        this.quad.render(renderer);
      } finally {
        renderer.setRenderTarget(previousTarget);
        renderer.setMRT(previousMrt);
      }
      const pixels = await renderer.readRenderTargetPixelsAsync(
        this.target,
        0,
        0,
        SKY_CAPTURE_TEXELS,
        1,
      );
      if (revision === this.revision) this.onCapture(pixels);
    } finally {
      this.isReading = false;
    }
  }
}
