import { usePreference } from "@loft/plugin/client/view";
import * as Schema from "effect/Schema";
import { createStore, useStore } from "zustand";

export const SetupStop = Schema.Literals(["models", "environments", "coding", "chats", "security", "composer"]);
export type SetupStop = typeof SetupStop.Type;

/** How far somebody has come, on any device: through setting up, and then to look around. */
const Progress = Schema.Literals(["new", "plugins", ...SetupStop.literals, "look", "done"]);
export type Progress = typeof Progress.Type;

export const useProgress = () => usePreference<Progress>("onboarding/tour", Progress, "new");

/** Where it was begun from in this window. Another one, and this one once it is loaded again, only offers to resume it. */
const begun = createStore<{ readonly from: Progress | undefined }>(() => ({ from: undefined }));
export const useBegun = () => useStore(begun, ({ from }) => from);
export const begin = (from: Progress | undefined): void => {
  begun.setState({ from });
};
