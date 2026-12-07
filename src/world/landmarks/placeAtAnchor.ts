import { Vector3, type Object3D } from "three";
import { assets } from "../../engine/assets/Assets";

const getAnchor = (name: string) => {
  const anchor = assets.getObject(name, assets.resources.terrainModel);
  anchor.updateWorldMatrix(true, false);
  return anchor;
};

export const getAnchorPosition = (name: string) =>
  new Vector3().setFromMatrixPosition(getAnchor(name).matrixWorld);

export const placeAtAnchor = (name: string, objects: Object3D[]) => {
  const anchor = getAnchor(name);
  for (const object of objects) object.applyMatrix4(anchor.matrixWorld);
};
