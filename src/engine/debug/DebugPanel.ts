import type {
  BindingParams,
  FolderApi,
  FolderParams,
  TpChangeEvent,
} from "tweakpane";
import { TOOLING_FLAGS } from "./toolingFlags";

const tweakpane = TOOLING_FLAGS.debug ? await import("tweakpane") : undefined;

const TABS = [
  { key: "engine", icon: "⚙️", title: "Engine" },
  { key: "rendering", icon: "⭐️", title: "Rendering" },
  { key: "atmosphere", icon: "☁️", title: "Atmosphere" },
  { key: "weather", icon: "🌧️", title: "Weather" },
  { key: "world", icon: "🌍", title: "World" },
  { key: "landmarks", icon: "🏛️", title: "Landmarks" },
  { key: "player", icon: "⚽️", title: "Player" },
] as const;

type BindingTarget = Parameters<FolderApi["addBinding"]>[0];
type ChangeHandler<T> = (event: TpChangeEvent<T>) => void;

export type DebugBinding<T> = {
  hidden: boolean;
  label: string | null | undefined;
  on: (eventName: "change", handler: ChangeHandler<T>) => DebugBinding<T>;
  refresh: () => void;
};

export type DebugFolder = {
  addFolder: (params: FolderParams) => DebugFolder;
  addBinding: <T extends BindingTarget, K extends keyof T>(
    target: T,
    key: K,
    params?: BindingParams,
  ) => DebugBinding<T[K]>;
  refresh: VoidFunction;
};

class DeadBinding<T> implements DebugBinding<T> {
  hidden = false;
  label: string | null | undefined;
  on = () => this;
  refresh = () => {};
}

class DeadFolder implements DebugFolder {
  addFolder = () => this;

  addBinding = <T extends BindingTarget, K extends keyof T>() =>
    new DeadBinding<T[K]>();

  refresh = () => {};
}

export class DebugPanel {
  readonly engine: DebugFolder;
  readonly rendering: DebugFolder;
  readonly atmosphere: DebugFolder;
  readonly weather: DebugFolder;
  readonly world: DebugFolder;
  readonly landmarks: DebugFolder;
  readonly player: DebugFolder;

  constructor() {
    const pane = tweakpane && new tweakpane.Pane({ title: "Revo Realms" });
    pane?.element.parentElement?.classList.add("debug-panel");
    const disabled = new DeadFolder();
    const tab = pane?.addTab({
      pages: TABS.map(({ icon }) => ({ title: icon })),
    });
    const pages = tab?.pages ?? [];
    for (const [index, { icon, title }] of TABS.entries())
      pages[index]?.addButton({ title: `${icon} ${title}` });
    this.engine = pages[0] ?? disabled;
    this.rendering = pages[1] ?? disabled;
    this.atmosphere = pages[2] ?? disabled;
    this.weather = pages[3] ?? disabled;
    this.world = pages[4] ?? disabled;
    this.landmarks = pages[5] ?? disabled;
    this.player = pages[6] ?? disabled;
  }
}

export const debugPanel = new DebugPanel();
