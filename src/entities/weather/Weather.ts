import { MathUtils, Vector2 } from "three";
import type { State } from "../../Game";
import { environment, eventBus, graphics, stage } from "../../systems";
import { Rain } from "./rain/Rain";
import { Snow } from "./snow/Snow";
import { config, uniforms, WEATHER_KIND } from "./weatherConfig";
import { WindParticles } from "./wind/WindParticles";
import { WindStreaks } from "./wind/WindStreaks";

const { BOX_ABOVE, BOX_BELOW } = config;
const PRECIPITATION_RAMP_SECONDS = 2.5;

export class Weather {
  private rain = new Rain();
  private snow = new Snow();
  private drawingBufferSize = new Vector2();
  private shownKind: number = WEATHER_KIND.wind;
  private shownShare = 0;

  constructor() {
    new WindParticles();
    new WindStreaks();
    eventBus.on("engine-render-update", this.onEngineUpdate);
  }

  private onEngineUpdate = ({ player, delta }: State) => {
    this.rampPrecipitation(delta);
    const kind = this.shownKind;
    uniforms.uKind.value = kind;
    const seedRoll = Math.random();
    uniforms.uRespawnSeed.value = Math.floor(seedRoll * 2 ** 32);

    const camera = stage.renderCamera;
    const { drawingBufferSize } = this;
    graphics.renderer.getDrawingBufferSize(drawingBufferSize);
    const halfFov = MathUtils.degToRad(camera.fov) / 2;
    const viewHeight = 2 * Math.tan(halfFov);
    uniforms.uPixelAngle.value = viewHeight / drawingBufferSize.y;
    const { x, y, z } = player.position;
    uniforms.uBoxCenter.value.set(x, z);
    uniforms.uBoxTop.value = y + BOX_ABOVE;
    uniforms.uBoxBottom.value = y - BOX_BELOW;

    const isRaining = kind === WEATHER_KIND.rain;
    const isSnowing = kind === WEATHER_KIND.snow;
    const { shownShare } = this;
    const isRainVisible = this.rain.update(
      delta,
      isRaining,
      shownShare,
      player.position,
    );
    const isSnowVisible = this.snow.update(delta, isSnowing, shownShare);
    const { uWetness, uPuddleLevel } = environment;
    const isGroundWet = uWetness.value + uPuddleLevel.value > 0;
    const isGroundSnowy = environment.uSnowCover.value > 0;
    const isGroundChanged = isGroundWet || isGroundSnowy;
    const needsSurface = isRainVisible || isSnowVisible || isGroundChanged;
    if (needsSurface) graphics.surfaceHeight.request();
  };

  private rampPrecipitation(delta: number) {
    const targetKind = getWeatherKind();
    const rampStep = delta / PRECIPITATION_RAMP_SECONDS;
    if (targetKind === this.shownKind) {
      this.shownShare = Math.min(this.shownShare + rampStep, 1);
      return;
    }
    this.shownShare = Math.max(this.shownShare - rampStep, 0);
    if (this.shownShare === 0) this.shownKind = targetKind;
  }
}

const getWeatherKind = () => {
  const { precipitationKind } = environment;
  if (precipitationKind === "rain") return WEATHER_KIND.rain;
  if (precipitationKind === "snow") return WEATHER_KIND.snow;
  return WEATHER_KIND.wind;
};
