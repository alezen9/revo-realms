import type { Assets } from "../../engine/assets/Assets";
import { Vector3, type Object3D } from "three";

const getAnchor = (assets: Assets, name: string) => {
  const anchor = assets.getObject(name, assets.resources.terrainModel);
  anchor.updateWorldMatrix(true, false);
  return anchor;
};

export const getAnchorPosition = (assets: Assets, name: string) =>
  new Vector3().setFromMatrixPosition(getAnchor(assets, name).matrixWorld);

export const placeAtAnchor = (
  assets: Assets,
  name: string,
  objects: Object3D[],
) => {
  const anchor = getAnchor(assets, name);
  for (const object of objects) object.applyMatrix4(anchor.matrixWorld);
};
