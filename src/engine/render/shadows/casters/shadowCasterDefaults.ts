import { SkinnedMesh, type Mesh } from "three";
import { float, texture } from "three/tsl";
import { RevoLambertMaterial } from "../../materials/RevoLambertMaterial";
import { RevoStandardMaterial } from "../../materials/RevoStandardMaterial";
import type { ShadowCasterOptions } from "./ShadowCasters";

export const getDefaultCaster = (
  mesh: Mesh,
): ShadowCasterOptions | undefined => {
  const { material } = mesh;
  const isRevoMaterial =
    material instanceof RevoLambertMaterial ||
    material instanceof RevoStandardMaterial;
  if (!isRevoMaterial || material.transparent) return;
  if (
    mesh instanceof SkinnedMesh ||
    mesh.geometry.morphAttributes.position ||
    material.positionNode ||
    material.displacementMap ||
    material.maskNode ||
    material.alphaTestNode
  )
    return;
  if (material.alphaTest === 0) return {};
  const { map, alphaMap, opacity } = material;
  if (
    material.colorNode ||
    material.opacityNode ||
    material.vertexColors ||
    (map && map.channel !== 0) ||
    (alphaMap && alphaMap.channel !== 0)
  )
    return;
  const mapOpacity = map ? texture(map).a : float(1);
  const alphaMapOpacity = alphaMap ? texture(alphaMap).g : float(1);
  return { opacityNode: mapOpacity.mul(alphaMapOpacity).mul(opacity) };
};
