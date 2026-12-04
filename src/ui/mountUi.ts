import { mount, unmount } from "svelte";
import type { ComponentProps } from "svelte";
import UiRoot from "./index.svelte";

export const mountUi = (props: ComponentProps<typeof UiRoot>) => {
  const ui = mount(UiRoot, { target: document.body, props });
  return () => {
    unmount(ui).catch((error) => console.error("[ui] Unmount failed.", error));
  };
};
