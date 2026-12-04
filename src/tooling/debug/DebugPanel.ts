import type {
  BindingParams,
  FolderApi,
  FolderParams,
  Pane,
  TpChangeEvent,
} from "tweakpane";
import { TOOLING_FLAGS } from "./toolingFlags";

const TABS = [
  { key: "engine", icon: "⚙️", title: "Engine" },
  { key: "rendering", icon: "⭐️", title: "Rendering" },
  { key: "atmosphere", icon: "☁️", title: "Atmosphere" },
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
  dispose: VoidFunction;
  addFolder: (params: FolderParams) => DebugFolder;
  addBinding: <T extends BindingTarget, K extends keyof T>(
    target: T,
    key: K,
    params?: BindingParams,
  ) => DebugBinding<T[K]>;
};

class DeadBinding<T> implements DebugBinding<T> {
  hidden = false;
  label: string | null | undefined;
  on = () => this;
  refresh = () => {};
}

class DeadFolder implements DebugFolder {
  dispose = () => {};
  addFolder = () => this;

  addBinding = <T extends BindingTarget, K extends keyof T>() =>
    new DeadBinding<T[K]>();
}

export class DebugPanel {
  readonly engine: DebugFolder;
  readonly rendering: DebugFolder;
  readonly atmosphere: DebugFolder;
  readonly world: DebugFolder;
  readonly landmarks: DebugFolder;
  readonly player: DebugFolder;

  private constructor(private readonly pane?: Pane) {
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
    this.world = pages[3] ?? disabled;
    this.landmarks = pages[4] ?? disabled;
    this.player = pages[5] ?? disabled;
  }

  static async create() {
    if (!TOOLING_FLAGS.debug) return new DebugPanel();
    const { Pane } = await import("tweakpane");
    const pane = new Pane({ title: "Revo Realms" });
    const { parentElement } = pane.element;
    if (parentElement) parentElement.classList.add("debug-panel");
    return new DebugPanel(pane);
  }

  dispose() {
    this.pane?.dispose();
  }
}
