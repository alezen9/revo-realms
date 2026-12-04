import { FogExp2, Scene } from "three";
import { densityFogFactor, float, Fn, mrt, reference, vec4 } from "three/tsl";
import type { Node } from "three/webgpu";

const fogDirectSun = Fn<[sun: Node<"vec3">], Node<"vec3">>(([sun], builder) => {
  const { material } = builder;
  if (
    !("fog" in material) ||
    !material.fog ||
    !("scene" in builder) ||
    !(builder.scene instanceof Scene)
  )
    return sun;
  const { fog } = builder.scene;
  if (!(fog instanceof FogExp2)) return sun;
  const density = reference("density", "float", fog);
  return sun.mul(float(1).sub(densityFogFactor(density)));
});

export const createShadowOutputs = (
  sun: Node<"vec3">,
  softShadow?: Node<"float">,
) => {
  const directSun = vec4(fogDirectSun(sun), 1);
  if (!softShadow) return mrt({ directSun });
  return mrt({ directSun, softShadow: vec4(softShadow) });
};
