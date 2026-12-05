import type { Node } from "three/webgpu";
import { screenUV, vec3, vec4 } from "three/tsl";
import type { DebugBinding, DebugFolder } from "../../tooling/debug/DebugPanel";
import type { MainScenePass } from "./passes/MainScenePass";
import type { VSMPass } from "./shadows/VSMPass";
import type { VolumetricLightPass } from "./passes/VolumetricLightPass";
import type { BloomPass } from "./passes/BloomPass";
import type { OutputPass } from "./passes/OutputPass";

type DebuggedPasses = {
  mainScenePass: MainScenePass;
  vsmPass: VSMPass;
  volumetricLightPass: VolumetricLightPass;
  bloomPass: BloomPass;
  outputPass: OutputPass;
};

export class FramePipelineDebug {
  private readonly view = { target: "Scene" };
  private readonly legend = { text: "" };
  private readonly views: Record<string, Node<"vec4">>;
  private readonly legends: Record<string, string>;
  private readonly legendBinding: DebugBinding<string>;

  constructor(
    rendering: DebugFolder,
    private readonly passes: DebuggedPasses,
  ) {
    const {
      mainScenePass,
      vsmPass,
      volumetricLightPass,
      bloomPass,
      outputPass,
    } = passes;
    const directSun = mainScenePass.directSun.sample(screenUV);
    const softShadow = mainScenePass.softShadow.sample(screenUV);
    const volumetricLight = volumetricLightPass.output.sample(screenUV);
    this.views = {
      Scene: outputPass.toneMapped,
      "Direct sun": vec4(directSun.rgb, 1),
      "Shadow softness": vec4(vec3(softShadow.r), 1),
      ...vsmPass.createDebugOutputs(),
      "Volumetric light": vec4(volumetricLight.rgb, 1),
    };
    this.legends = vsmPass.createDebugLegends();

    const output = rendering.addFolder({ title: "Output", expanded: false });
    const viewOptions: Record<string, string> = {};
    for (const view of Object.keys(this.views)) viewOptions[view] = view;
    output
      .addBinding(this.view, "target", { label: "View", options: viewOptions })
      .on("change", this.selectView);
    let rows = 1;
    for (const legend of Object.values(this.legends))
      rows = Math.max(rows, legend.split("\n").length);
    this.legendBinding = output.addBinding(this.legend, "text", {
      label: undefined,
      readonly: true,
      multiline: true,
      rows,
    });
    const bloomFolder = rendering.addFolder({
      title: "Bloom",
      expanded: false,
    });
    bloomPass.addBindings(bloomFolder);
    const shadowsFolder = rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    vsmPass.addBindings(shadowsFolder);
    this.selectView();
  }

  private selectView = () => {
    const { target } = this.view;
    const { outputPass, vsmPass } = this.passes;
    const view = this.views[target] ?? this.views.Scene;
    outputPass.show(view);
    vsmPass.setDebugView(target);
    const legend = this.legends[target];
    this.legend.text = legend ?? "";
    this.legendBinding.hidden = !legend;
  };
}
