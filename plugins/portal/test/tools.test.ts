import { expect, layer } from "@effect/vitest";
import { CallId } from "@loft/domain/CallId";
import { PluginId } from "@loft/domain/Plugin";
import { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import { makeAdded } from "@loft/plugin/Opening";
import { Self } from "@loft/plugin/Self";
import { Caller } from "@loft/plugin/server/Caller";
import { Tools } from "@loft/plugin/server/Tools";
import type { PluginTools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import type { Audience } from "../src/Portal.ts";
import { Domain } from "../src/server/Domain.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import { tools } from "../src/server/tools.ts";
import { craftOf, DOMAIN, PortalsHere, PROJECT } from "./portalHost.ts";

const caller = Effect.provideService(Caller, {
  threadId: ThreadId.make("thread"),
  projectId: PROJECT,
  isSubagent: false,
});

/** What agents have, once there is a domain. */
const portalTools = Effect.gen(function* () {
  yield* Effect.orDie((yield* PortalStore).setDomain(DOMAIN));
  const added = yield* makeAdded<PluginTools>();
  yield* Layer.build(
    tools.pipe(
      Layer.provide([
        Layer.succeed(Tools, { add: added.add }),
        Layer.succeed(Self, { id: PluginId.make("portal"), name: "Portal", tell: () => Effect.void }),
        Layer.mock(Domain, { isThere: Effect.succeed(true) }),
      ]),
    ),
  );
  const [offer] = yield* added.all;
  const open = yield* Effect.fromNullishOr(offer?.thing.tools.find(({ name }) => name === "open"));
  const callId = CallId.make("call");
  return {
    /** What the person is asked about. */
    asks: (input: object) =>
      (open.asks?.of(input, { callId, isForOutside: false }) ?? Effect.die("It asks nothing")).pipe(caller),
    open: (input: object) =>
      open.run(input, { callId, inScript: false, output: () => {}, resumes: () => false }).pipe(
        caller,
        Effect.map((output) => JSON.parse(Tool.outputOf(output).text)),
      ),
  };
});

layer(PortalsHere)("agents", (it) => {
  it.effect("ask for a craft by its name and by who sees it, so that leave for one is none for another", () =>
    Effect.gen(function* () {
      const { asks } = yield* portalTools;
      craftOf("<p>tides</p>", { path: "asked/tides.html", title: "The tides" });
      const targetsFor = (who: Audience) => asks({ craft: "asked/tides.html", name: "Tides", who });
      const all = yield* Effect.forEach(["me", "link", "everybody"] as const, targetsFor);
      expect(all.flat().map(({ target }) => target)).toEqual([
        "craft asked/tides.html",
        "craft asked/tides.html for whoever has the link",
        "craft asked/tides.html for everybody",
      ]);
      expect(all[1]?.[0]).toMatchObject({ detail: "Tides: The tides" });
      // They agree to what is shown later, too.
      expect(all[1]?.[0]?.doubt).toBe(
        "Whoever has the link can see it, for a day, with each version that is shown from now on.",
      );
    }),
  );

  it.effect("open one to a craft, by as much of its path as tells it from others", () =>
    Effect.gen(function* () {
      const { open } = yield* portalTools;
      craftOf("", { path: "/workspace/a/opened.html" });
      craftOf("", { path: "/workspace/b/opened.html" });
      expect(yield* open({ craft: "a/opened.html", name: "Opened", who: "everybody" })).toMatchObject({
        leadsTo: "craft /workspace/a/opened.html",
        who: "everybody",
        url: expect.stringMatching(/^https:\/\/opened-[a-z]{5}\.pages\.example\/$/),
      });
      const several = yield* Effect.flip(open({ craft: "opened.html", name: "Opened" }));
      expect(several.message).toContain("There are several");
      const none = yield* Effect.flip(open({ craft: "other.html", name: "Opened" }));
      expect(none.message).toContain("No craft other.html was shown here");
      const both = yield* Effect.flip(open({ craft: "a/opened.html", port: 5173, name: "Opened" }));
      expect(both.message).toBe("Say a `port`, or a `craft`");
    }),
  );
});
