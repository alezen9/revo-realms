import { Vector2 } from "three";

// written only by the weather in world/weather
export const weatherState = {
  cloudCover: 0.3,
  cloudSpeed: 1.2,
  cloudDirectionXZ: new Vector2(0, -1),
  windVelocityXZ: new Vector2(0, -3),
  mist: 0,
  humidHaze: 0,
  lightningFlash: 0,
  rainbow: 0,
};
