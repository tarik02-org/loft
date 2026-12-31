// @module-tag database
import { stays, waitUntil } from "@loft/domain/testing/waiting";
import * as Effect from "effect/Effect";
import { BOT_TOKEN, messageOf } from "@loft/plugin-slack/testing/fakeSlack";
import { expect, layer } from "@effect/vitest";

import { byWebhook, makeSlackKit, secretOf, sendSigned } from "./support/kits/slackKit.ts";
import { hastened } from "./support/hastened.ts";
import { zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { forFile } from "./support/forFile.ts";

const { chats, plugins, workspaces } = await forFile(makeSlackKit);
/** Until requests that were turned away are told. */
const clock = hastened("5 seconds");

// All else is in `plugins/slack/test`, without a server. Here Loft itself looks at how requests are signed, and the plugin
// stands in a whole one, with its table and what is sealed there.
layer(LoftTest({ plugins, clock }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("lets in only requests that Slack has signed just now, and answers when Slack asks for the address", () =>
    Effect.gen(function* () {
      const { save, shown, draft } = yield* workspaces;
      const { id: zoneId } = yield* zone;
      const { hookKey } = yield* draft;
      const early = yield* sendSigned(hookKey, messageOf("too early", "10.000100"));
      yield* save(byWebhook(zoneId, yield* secretOf(BOT_TOKEN), hookKey));
      const problems = [(yield* shown)[0]?.problem];
      const wrong = [
        yield* sendSigned(hookKey, messageOf("a", "11.000100"), { secret: "another" }),
        yield* sendSigned(hookKey, messageOf("b", "11.000100"), { ago: 6 * 60 }),
        yield* sendSigned(hookKey, messageOf("c", "11.000100"), { ago: -6 * 60 }),
      ];
      const asked = yield* sendSigned(hookKey, { type: "url_verification", challenge: "3eZb", token: "deprecated" });
      problems.push((yield* shown)[0]?.problem);
      // That of those before is told only now, when it is not so any more.
      problems.push(yield* Effect.map(shown, ([one]) => one?.problem).pipe(stays((problem) => problem === null)));
      yield* sendSigned(hookKey, messageOf("d", "11.000100"), { secret: "another" });
      const refused = yield* Effect.map(shown, ([one]) => one?.problem).pipe(
        waitUntil("the wrong secret to be told", (problem) => typeof problem === "string"),
      );
      const other = yield* sendSigned(hookKey, { ...messageOf("of another app", "11.000100"), api_app_id: "A0ELSE" });
      const nonsense = yield* sendSigned(hookKey, "payload=nonsense");
      expect(early.status).toBe(404);
      expect(wrong.map(({ status }) => status)).toEqual([401, 401, 401]);
      expect(asked).toEqual({ status: 200, text: '{"challenge":"3eZb"}' });
      expect(problems[0]).toContain("Slack has not come to this address yet");
      expect(problems.slice(1)).toEqual([null, null]);
      expect(refused).toContain("not signed with this signing secret");
      expect([other.status, nonsense.status]).toEqual([200, 400]);
      // Whoever listens has heard none of these.
      expect(chats.heard).toEqual([]);
      // Slack sends again what comes before somebody listens.
      yield* sendSigned(hookKey, messageOf("ahoy", "12.000100")).pipe(
        waitUntil("a message to be taken", ({ status }) => status === 200),
      );
      expect(chats.heard).toMatchObject([{ message: { text: "ahoy" } }]);
    }),
  );
});
