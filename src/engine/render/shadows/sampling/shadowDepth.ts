import type { Node } from "three/webgpu";
import { Fn } from "three/tsl";

export const getDistanceAt = Fn<
  [receiver: Node<"vec4">, slope: Node<"vec2">, pagePosition: Node<"vec2">],
  Node<"float">
>(([receiver, slope, pagePosition]) => {
  const pageOffset = pagePosition.sub(receiver.xy);
  return receiver.z.add(slope.dot(pageOffset));
});

export const isPageResident = Fn<[page: Node<"uint">], Node<"bool">>(([page]) =>
  page.notEqual(0),
);
