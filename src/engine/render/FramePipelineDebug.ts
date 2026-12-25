import type { Node } from "three/webgpu";
import {
  float,
  screenCoordinate,
  screenUV,
  uvec2,
  vec3,
  vec4,
} from "three/tsl";
import { debugPanel, type DebugBinding } from "../debug/DebugPanel";
import type { FramePipeline } from "./FramePipeline";

export class FramePipelineDebug {
  private readonly view = { target: "Scene" };
  private readonly legend = { text: "" };
  private readonly views: Record<string, Node<"vec4">>;
  private readonly legends: Partial<Record<string, string>>;
  private readonly legendBinding: DebugBinding<string>;

  constructor(private readonly framePipeline: FramePipeline) {
    const {
      mainScenePass,
      shadowPass,
      volumetricFogPass,
      bloomPass,
      outputPass,
    } = framePipeline;
    const directSun = mainScenePass.directSun.sample(screenUV);
    const depth = mainScenePass.loadNearestDepth(uvec2(screenCoordinate));
    const viewDistance = mainScenePass.getSurface(screenUV, depth).w;
    const fog = volumetricFogPass.sampleFog(screenUV, viewDistance);
    const fogTransmittance = volumetricFogPass.sampleFog(
      screenUV,
      float(1e4),
    ).a;
    this.views = {
      Scene: outputPass.toneMapped,
      "Direct sun": vec4(directSun.rgb, 1),
      ...shadowPass.createDebugOutputs(),
      "Volumetric fog light": vec4(fog.rgb, 1),
      "Volumetric fog transmittance": vec4(vec3(fogTransmittance), 1),
    };
    const legends = shadowPass.createDebugLegends();
    this.legends = legends;

    const output = debugPanel.rendering.addFolder({
      title: "Output",
      expanded: false,
    });
    const viewOptions: Record<string, string> = {};
    for (const view of Object.keys(this.views)) viewOptions[view] = view;
    output
      .addBinding(this.view, "target", { label: "View", options: viewOptions })
      .on("change", this.selectView);
    let rows = 1;
    for (const legend of Object.values(legends))
      rows = Math.max(rows, legend.split("\n").length);
    this.legendBinding = output.addBinding(this.legend, "text", {
      label: undefined,
      readonly: true,
      multiline: true,
      rows,
    });
    const bloomFolder = debugPanel.rendering.addFolder({
      title: "Bloom",
      expanded: false,
    });
    bloomPass.addBindings(bloomFolder);
    const fogFolder = debugPanel.rendering.addFolder({
      title: "Volumetric fog",
      expanded: false,
    });
    volumetricFogPass.addBindings(fogFolder);
    const shadowsFolder = debugPanel.rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    shadowPass.addBindings(shadowsFolder);
    this.selectView();
  }

  private selectView = () => {
    const { target } = this.view;
    const view = this.views[target];
    this.framePipeline.outputPass.show(view);
    const legend = this.legends[target];
    this.legend.text = legend ?? "";
    this.legendBinding.hidden = !legend;
  };
}
