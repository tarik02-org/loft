import { calls, openApp, user } from "./app.ts";

import { CallId } from "@loft/domain/CallId";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CardId } from "@loft/domain/CredentialCard";
import { NO_ZONE } from "@loft/domain/Zones";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// A credential goes from one thread to its project: what is said before, and what is asked for.

const TRIAL = CredentialRef.make("loft/trial-db");
const MOVED = CredentialRef.make("loft/trial-db~1");

let app: Awaited<ReturnType<typeof openApp>>;
let moved: Array<unknown> = [];
let tried: Array<unknown> = [];
const place = { page: "projects", row: "beside" } as const;
const loser = { kind: "Instructions", name: "Lighthouses", place, needsIt: false, holdsIt: false, problem: null };

beforeAll(async () => {
  app = await openApp(["kept"], (server) => {
    const credential = {
      ref: TRIAL,
      kind: "login" as const,
      description: "Of the trial",
      zones: NO_ZONE,
      isOfThread: true,
    } as const;
    server.answer("credentials.list", () => ({ stores: [OWN_STORE], credentials: [credential] }));
    server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
    server.answer("secrets.card", () => [
      { ref: TRIAL, state: "here", hasValue: true, hasCode: false, isOfThread: true },
    ]);
    server.answer("credentials.tryMove", (input) => {
      tried.push(input);
      return { ref: MOVED, problem: null, loses: [loser] };
    });
    server.answer("credentials.move", (input) => {
      moved.push(input);
      return MOVED;
    });
  });
});
beforeEach(() => {
  [moved, tried] = [[], []];
});

it("says who will not get it any more before it is moved, and moves it to the project that was chosen", async () => {
  app.say("kept", "idle", [
    user("Keep it"),
    calls("show", "show_credentials", { credentials: [{ name: TRIAL }] }),
    {
      _tag: "ToolResult",
      callId: CallId.make("show"),
      name: "show_credentials",
      text: "",
      isError: false,
      cards: [{ id: CardId.make("card"), credentials: [{ ref: TRIAL, kind: "login" }] }],
    },
  ]);
  await app.open("kept");
  await app.press("Keep for good…");
  await app.press("One project");
  await expect.poll(() => document.body.textContent).toContain("won't get it any more:InstructionsLighthouses");
  expect(moved).toEqual([]);
  expect(tried.at(-1)).toMatchObject({ ref: TRIAL, to: { _tag: "Project" } });
  await app.press("Keep");
  await expect.poll(() => moved).toMatchObject([{ ref: TRIAL, to: { _tag: "Project" }, description: "Of the trial" }]);
});
