import { HalfFloatType } from "three";
import { StorageTexture } from "three/webgpu";

export const createLut = (name: string, width: number, height: number) => {
  const lut = new StorageTexture(width, height);
  lut.name = name;
  lut.type = HalfFloatType;
  lut.generateMipmaps = false;
  return lut;
};
