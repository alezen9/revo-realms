import { mount, unmount } from "svelte";
import UiRoot from "./index.svelte";

export const mountUi = () => {
  const ui = mount(UiRoot, { target: document.body });
  return () => {
    unmount(ui).catch((error) => console.error("[ui] Unmount failed.", error));
  };
};
