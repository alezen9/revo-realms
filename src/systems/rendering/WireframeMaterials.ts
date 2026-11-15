import { vec4 } from "three/tsl";
import {
  MeshBasicNodeMaterial,
  SpriteNodeMaterial,
  type Node,
  type NodeMaterial,
} from "three/webgpu";

const WIREFRAME_COLOR = vec4(1);
const shadedOutputs = new WeakMap<NodeMaterial, Node | null>();

export class WireframeBasicMaterial extends MeshBasicNodeMaterial {
  toggleWireframe() {
    toggleWireframe(this);
  }
}

export class WireframeSpriteMaterial extends SpriteNodeMaterial {
  declare wireframe: boolean;

  toggleWireframe() {
    toggleWireframe(this);
  }
}

type WireframeMaterial = NodeMaterial & { wireframe: boolean };
export type WireframeToggle = { toggleWireframe: () => void };

export const toggleWireframe = (material: WireframeMaterial) => {
  const isWireframe = !material.wireframe;
  if (isWireframe) shadedOutputs.set(material, material.outputNode);
  const shadedOutput = shadedOutputs.get(material) ?? null;
  material.wireframe = isWireframe;
  material.outputNode = isWireframe ? WIREFRAME_COLOR : shadedOutput;
  material.needsUpdate = true;
};
