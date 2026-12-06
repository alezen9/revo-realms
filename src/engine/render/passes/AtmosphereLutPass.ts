import { MultipleScatteringLut } from "../atmosphere/luts/MultipleScatteringLut";
import { SkyViewLut } from "../atmosphere/luts/SkyViewLut";
import { TransmittanceLut } from "../atmosphere/luts/TransmittanceLut";
import { renderDevice } from "../RenderDevice";

export class AtmosphereLutPass {
  readonly transmittance = new TransmittanceLut();
  readonly multipleScattering = new MultipleScatteringLut(this.transmittance);
  readonly skyView = new SkyViewLut(
    this.transmittance,
    this.multipleScattering,
  );
  private hasRenderedStaticLuts = false;

  render() {
    const { renderer } = renderDevice;
    if (!this.hasRenderedStaticLuts) {
      this.transmittance.render(renderer);
      this.multipleScattering.render(renderer);
      this.hasRenderedStaticLuts = true;
    }
    this.skyView.render(renderer);
  }

  invalidate() {
    this.hasRenderedStaticLuts = false;
    this.skyView.invalidate();
  }

  warmup() {
    this.render();
  }

  dispose() {
    this.skyView.dispose();
    this.multipleScattering.dispose();
    this.transmittance.dispose();
  }
}
