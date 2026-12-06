import { FloatType } from "three";
import { NodeMaterial, QuadMesh, RenderTarget, type Node } from "three/webgpu";
import { renderDevice } from "../RenderDevice";

export const SKY_CAPTURE_TEXELS = 4;
const CAPTURE_INTERVAL_SECONDS = 1;

type CaptureListener = (
  pixels: ArrayLike<number>,
  isRequested: boolean,
) => void;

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
  }

  update(delta: number) {
    this.secondsSinceCapture += delta;
  }

  render() {
    if (this.isReading) return;
    const isDue = this.secondsSinceCapture >= CAPTURE_INTERVAL_SECONDS;
    if (!isDue && !this.isRequested) return;
    void this.capture();
  }

  warmup() {
    return this.capture();
  }

  dispose() {
    this.material.dispose();
    this.target.dispose();
  }

  private async capture() {
    const { renderer } = renderDevice;
    const { isRequested } = this;
    this.isRequested = false;
    this.secondsSinceCapture = 0;
    this.isReading = true;
    const previousTarget = renderer.getRenderTarget();
    const previousMrt = renderer.getMRT();
    renderer.setMRT(null);
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
    renderer.setRenderTarget(previousTarget);
    renderer.setMRT(previousMrt);
    const pixels = await renderer.readRenderTargetPixelsAsync(
      this.target,
      0,
      0,
      SKY_CAPTURE_TEXELS,
      1,
    );
    this.isReading = false;
    this.onCapture(pixels, isRequested);
  }
}
