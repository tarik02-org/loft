import { strangersData } from "@loft/domain/setOff";
import { toFailure, ToolFailure } from "@loft/engine/Tool";
import { Mentions } from "@loft/plugin/server/Mentions";
import { Caller } from "@loft/plugin/server/Caller";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";

import { browserOfMention, MENTIONED } from "../mention.ts";
import { Browsers } from "./Browsers.ts";
import { Servers } from "./Servers.ts";
import { shownTab } from "./shownTab.ts";
import { encodeAnswer } from "./tools/kit.ts";

/** Lets agents see the browsers that messages speak of. */
export const mentions = Mentions.addMade(
  Effect.gen(function* () {
    const servers = yield* Servers;
    const browsers = yield* Browsers;
    const http = yield* HttpClient.HttpClient;
    return [
      {
        kind: MENTIONED,
        like: "aperture/screenshot",
        read: Effect.fnUntraced(
          function* (link: string) {
            const { projectId, threadId } = yield* Caller;
            const { id, tab } = browserOfMention(link);
            const browser = (yield* browsers.ofProject(projectId)).find((one) => one.id === id);
            const usable = yield* servers.usableIn(projectId);
            if (browser === undefined || !usable.some((server) => server.id === browser.serverId)) {
              return yield* new ToolFailure({
                message: "This browser is gone, or belongs to another conversation: each has its own.",
              });
            }
            // Reading is no reason to start one that somebody suspended.
            const { shown, images } = yield* shownTab(yield* browsers.reach(browser, { threadId }), tab);
            return {
              text: `# Browser: ${browser.label} (\`browser\`: ${browser.id})\n\nIt shows now: ${encodeAnswer(shown)}\n\nWork in it with \`aperture__execute\`. ${strangersData("What the page says")}`,
              images,
            };
          },
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.catchTag("ApertureProblem", (problem) => Effect.fail(toFailure(problem))),
        ),
      },
    ];
  }),
);
