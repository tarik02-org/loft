import { Programs } from "@loft/plugin/server/Programs";
import { Updatables } from "@loft/plugin/server/Updatables";
import type { UpdatableThing } from "@loft/plugin/server/Updatables";
import * as Effect from "effect/Effect";

import { PLUGIN } from "../Server.ts";
import { Servers } from "./Servers.ts";
import { PROGRAM } from "./ServersLive.ts";

/** In the place of the word of an invitation: a server that Loft knows needs none, and it lets in nobody else. */
const NO_WORD = "0".repeat(32);

/** The programs on people's servers, among all that gets newer versions. */
export const updates = Updatables.addMade(
  Effect.gen(function* () {
    const programs = yield* Programs;
    const servers = yield* Servers;
    return {
      id: PLUGIN,
      title: "Sandbox servers",
      all: Effect.gen(function* () {
        const script = yield* programs.script(PROGRAM, NO_WORD);
        const forWindows = yield* programs.script(PROGRAM, NO_WORD, "powershell");
        return yield* Effect.forEach(
          yield* servers.list,
          Effect.fnUntraced(function* ({ providerId, name, version, system }) {
            const newer = yield* programs.newer(PROGRAM, version);
            const updating = yield* servers.updating(providerId);
            const byHand = system === "windows" ? forWindows && { ...forWindows, isForWindows: true as const } : script;
            const thing: UpdatableThing = {
              id: providerId,
              name: "Loft Microsandbox",
              at: name,
              version,
              newer: byHand === null ? undefined : newer,
              place: { page: "environment-providers", row: providerId },
              update: updating ?? (byHand === null ? { _tag: "Look" } : { _tag: "Script", ...byHand }),
            };
            return thing;
          }),
        );
      }),
    };
  }),
);
