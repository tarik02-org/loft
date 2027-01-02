import { ask } from "@loft/database/Store";
import { apartPolicy } from "@loft/domain/apart";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CraftPages } from "../contract/CraftPages.ts";
import type { CraftId } from "../contract/CraftId.ts";
import { asFile } from "../dress.ts";
import { OUTSIDE } from "../outside.ts";
import { CraftStore } from "./CraftStore.ts";

/** Nobody frames it, and its links open as those of any page do, also in a tab of their own. */
const POLICY = apartPolicy({
  sandbox: ["allow-modals", "allow-popups", "allow-popups-to-escape-sandbox"],
  framedBy: "'none'",
});

/** What other plugins may show of crafts. */
export const CraftPagesLive = Layer.effect(
  CraftPages,
  Effect.map(CraftStore, (store) => {
    const get = Effect.fn("CraftPages.get")((id: CraftId) =>
      Effect.map(
        ask(store.get(id)),
        (found) => found && { id, projectId: found.projectId, title: found.title, path: found.file.path },
      ),
    );

    const ofProject = Effect.fn("CraftPages.ofProject")((projectId: ProjectId) =>
      Effect.map(ask(store.of(projectId)), (all) =>
        all.map(({ id, title, file: { path } }) => ({ id, projectId, title, path })),
      ),
    );

    const page = Effect.fn("CraftPages.page")(function* (id: CraftId) {
      const found = yield* ask(store.get(id));
      const last = found && (yield* ask(store.page(found.projectId, found.file)));
      return last && { html: asFile(last.page, OUTSIDE), policy: POLICY };
    });

    return CraftPages.of({ get, ofProject, page });
  }),
);
