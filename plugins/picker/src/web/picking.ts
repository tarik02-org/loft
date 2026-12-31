import { makeCommand } from "@loft/plugin/client/Command";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";

import { ABOUT } from "../about.ts";

export const PICK = makeCommand({
  plugin: ABOUT.id,
  name: "pick",
  title: "Pick an element of the app",
  group: "This thread",
  keys: ["Mod+Alt+P"],
  words: "inspect select component screenshot",
});

/** Whether an element is being picked. The page has one pointer, so it is the same for all of it. */
const picking = createStore<{ readonly isOn: boolean }>(() => ({ isOn: false }));

export const useIsPicking = (): boolean => useStore(picking, ({ isOn }) => isOn);
export const setPicking = (isOn: boolean): void => {
  picking.setState({ isOn });
};
