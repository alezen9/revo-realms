import type {
  BindingParams,
  FolderApi,
  FolderParams,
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
  addFolder = () => this;

  addBinding = <T extends BindingTarget, K extends keyof T>() =>
    new DeadBinding<T[K]>();
}

class PendingBinding<T> implements DebugBinding<T> {
  private handlers: ChangeHandler<T>[] = [];
  private binding?: DebugBinding<T>;
  private isHidden = false;
  private pendingLabel?: string | null;

  get hidden() {
    return this.isHidden;
  }

  set hidden(isHidden: boolean) {
    this.isHidden = isHidden;
    if (this.binding) this.binding.hidden = isHidden;
  }

  get label() {
    return this.binding ? this.binding.label : this.pendingLabel;
  }

  set label(label: string | null | undefined) {
    this.pendingLabel = label;
    if (this.binding) this.binding.label = label;
  }

  refresh() {
    this.binding?.refresh();
  }

  on = (eventName: "change", handler: ChangeHandler<T>) => {
    const { binding } = this;
    if (binding) binding.on(eventName, handler);
    else this.handlers.push(handler);
    return this;
  };

  attach(binding: DebugBinding<T>) {
    this.binding = binding;
    binding.hidden = this.isHidden;
    if (this.pendingLabel !== undefined) binding.label = this.pendingLabel;
    for (const handler of this.handlers) binding.on("change", handler);
    this.handlers = [];
  }
}

class PendingFolder implements DebugFolder {
  private operations: ((folder: DebugFolder) => void)[] = [];
  private folder?: DebugFolder;

  addFolder = (params: FolderParams) => {
    const child = new PendingFolder();
    const { folder } = this;
    if (folder) child.attach(folder.addFolder(params));
    else this.operations.push((host) => child.attach(host.addFolder(params)));
    return child;
  };

  addBinding = <T extends BindingTarget, K extends keyof T>(
    target: T,
    key: K,
    params?: BindingParams,
  ) => {
    const binding = new PendingBinding<T[K]>();
    const { folder } = this;
    if (folder) binding.attach(folder.addBinding(target, key, params));
    else
      this.operations.push((host) =>
        binding.attach(host.addBinding(target, key, params)),
      );
    return binding;
  };

  attach(folder: DebugFolder) {
    this.folder = folder;
    for (const operation of this.operations) operation(folder);
    this.operations = [];
  }
}

export class DebugPanel {
  readonly engine = createTabFolder();
  readonly rendering = createTabFolder();
  readonly atmosphere = createTabFolder();
  readonly world = createTabFolder();
  readonly landmarks = createTabFolder();
  readonly player = createTabFolder();

  async initAsync() {
    if (!TOOLING_FLAGS.debug) return;

    const { Pane } = await import("tweakpane");
    const pane = new Pane({ title: "Revo Realms" });
    const { parentElement } = pane.element;
    if (parentElement) parentElement.classList.add("debug-panel");
    const tab = pane.addTab({
      pages: TABS.map(({ icon }) => ({ title: icon })),
    });
    for (const [index, { key, icon, title }] of TABS.entries()) {
      const page = tab.pages[index];
      page.addButton({ title: `${icon} ${title}` });
      const folder = this[key];
      if (folder instanceof PendingFolder) folder.attach(page);
    }
  }
}

const createTabFolder = (): DebugFolder =>
  TOOLING_FLAGS.debug ? new PendingFolder() : new DeadFolder();
