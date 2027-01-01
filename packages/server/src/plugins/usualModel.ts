import { ask } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import { Rejected } from "@loft/domain/error";
import { defaultChoice, modelOption } from "@loft/domain/Settings";
import * as Effect from "effect/Effect";

import { ThreadStore } from "../history/ThreadStore.ts";
import { makeSettingsAt } from "./settingsAt.ts";

/**
 * What the app shows as chosen for a new thread: what settings say, for this option of a plugin first, or else what the
 * person had last.
 */
export const makeUsualModel = Effect.gen(function* () {
  const settingsAt = yield* makeSettingsAt;
  const threadStore = yield* ThreadStore;
  return Effect.fnUntraced(function* (id: ProjectId | null, option?: string) {
    const settings = yield* settingsAt(id);
    const said = (option === undefined ? undefined : modelOption(settings, option)) ?? settings.model;
    if (said !== undefined) {
      return defaultChoice(settings, said.value);
    }
    const last = (yield* ask(threadStore.list)).find(({ parent }) => parent === null);
    if (last === undefined) {
      return yield* new Rejected({
        reason: "Invalid",
        detail: "No default model is set. Choose one for new threads in Settings.",
      });
    }
    const { profile, model, effort } = last;
    return profile === undefined || profile.id === null
      ? { model, effort }
      : { model: { profile: profile.id }, effort: null };
  });
});
