import { AgXToneMapping, NeutralToneMapping } from "three";
import type { Node } from "three/webgpu";
import { float, screenUV, vec3, vec4 } from "three/tsl";
import type { DebugBinding, DebugFolder } from "../debug/DebugPanel";
import type { MainScenePass } from "./passes/MainScenePass";
import type { ShadowPass } from "./shadows/ShadowPass";
import type { VolumetricFogPass } from "./passes/VolumetricFogPass";
import type { BloomPass } from "./passes/BloomPass";
import type { OutputPass } from "./passes/OutputPass";

type DebuggedPasses = {
  mainScenePass: MainScenePass;
  shadowPass: ShadowPass;
  volumetricFogPass: VolumetricFogPass;
  bloomPass: BloomPass;
  outputPass: OutputPass;
};

export class FramePipelineDebug {
  private readonly view = { target: "Scene" };
  private readonly legend = { text: "" };
  private readonly views: Record<string, Node<"vec4">>;
  private readonly legends: Partial<Record<string, string>>;
  private readonly legendBinding: DebugBinding<string>;

  constructor(
    rendering: DebugFolder,
    private readonly passes: DebuggedPasses,
  ) {
    const {
      mainScenePass,
      shadowPass,
      volumetricFogPass,
      bloomPass,
      outputPass,
    } = passes;
    const directSun = mainScenePass.directSun.sample(screenUV);
    const softShadow = mainScenePass.softShadow.sample(screenUV);
    const { sampler } = shadowPass;
    const depth = sampler.sampleDepth(screenUV);
    const viewDistance = sampler.getReceiver(screenUV, depth).w;
    const fog = volumetricFogPass.sampleFog(screenUV, viewDistance);
    const fogTransmittance = volumetricFogPass.sampleFog(
      screenUV,
      float(1e4),
    ).a;
    this.views = {
      Scene: outputPass.toneMapped,
      "Scene with AgX": outputPass.toneMapWith(AgXToneMapping),
      "Scene with Khronos Neutral": outputPass.toneMapWith(NeutralToneMapping),
      "Direct sun": vec4(directSun.rgb, 1),
      "Shadow softness": vec4(vec3(softShadow.r), 1),
      ...shadowPass.createDebugOutputs(),
      "Volumetric fog light": vec4(fog.rgb, 1),
      "Volumetric fog transmittance": vec4(vec3(fogTransmittance), 1),
    };
    const legends = shadowPass.createDebugLegends();
    this.legends = legends;

    const output = rendering.addFolder({ title: "Output", expanded: false });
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
    const bloomFolder = rendering.addFolder({
      title: "Bloom",
      expanded: false,
    });
    bloomPass.addBindings(bloomFolder);
    const fogFolder = rendering.addFolder({
      title: "Volumetric fog",
      expanded: false,
    });
    volumetricFogPass.addBindings(fogFolder);
    const shadowsFolder = rendering.addFolder({
      title: "Shadows",
      expanded: false,
    });
    shadowPass.addBindings(shadowsFolder);
    this.selectView();
  }

  private selectView = () => {
    const { target } = this.view;
    const { outputPass, shadowPass } = this.passes;
    const view = this.views[target];
    outputPass.show(view);
    shadowPass.setDebugView(target);
    const legend = this.legends[target];
    this.legend.text = legend ?? "";
    this.legendBinding.hidden = !legend;
  };
}
