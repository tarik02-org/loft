import { calls, openApp, user } from "./app.ts";

import { CallId } from "@loft/domain/CallId";
import { CredentialRef, OWN_STORE } from "@loft/domain/Credential";
import { CardId } from "@loft/domain/CredentialCard";
import type { CardCredential, CardCredentialNow } from "@loft/domain/CredentialCard";
import type { ItemContent } from "@loft/domain/Thread";
import { NO_ZONE } from "@loft/domain/Zones";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// The card of credentials that an agent shows: when a value comes, and by which proof.

const ADMIN = CredentialRef.make("loft/forge-admin");
const TRIAL = CredentialRef.make("loft/trial-admin");
const TOKEN = CredentialRef.make("loft/forge-token");
const VALUES: Readonly<Record<string, string>> = { [ADMIN]: "harbour-admin-42", [TOKEN]: "harbour-token-43" };
const here = { state: "here", hasValue: true, hasCode: false } as const;

let app: Awaited<ReturnType<typeof openApp>>;
/** What the server was asked for a value with. */
let asked: Array<{ readonly ref: string; readonly card?: string; readonly proof: { readonly _tag: string } }> = [];
let now: ReadonlyArray<CardCredentialNow> = [];
/** Whether the server still takes a pass. */
let isPassGood = true;

const BOTH: ReadonlyArray<CardCredential> = [
  { ref: ADMIN, kind: "login", note: "To sign in at the forge" },
  { ref: TOKEN, kind: "secret" },
];
const showing = (credentials: ReadonlyArray<CardCredential>): ReadonlyArray<ItemContent> => [
  user("What is the password?"),
  calls("show", "show_credentials", { credentials: credentials.map(({ ref }) => ({ name: ref })) }),
  {
    _tag: "ToolResult",
    callId: CallId.make("show"),
    name: "show_credentials",
    text: "The person has a card",
    isError: false,
    cards: [
      {
        id: CardId.make("card"),
        credentials,
      },
    ],
  },
];

beforeAll(async () => {
  app = await openApp(["shown", "passed", "gone", "kept"], (server) => {
    server.answer("secrets.card", () => now);
    server.answer("secrets.list", () => ({ stores: [], secrets: [] }));
    server.answer("credentials.list", () => ({
      stores: [OWN_STORE],
      credentials: [{ ref: TRIAL, kind: "login", description: "Admin of the trial", zones: NO_ZONE, isOfThread: true }],
    }));
    const others = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const request = new Request(input instanceof Request ? input : new URL(input, "http://localhost/"), init);
      if (new URL(request.url).pathname !== "/api/auth/credential-value") {
        return others(request);
      }
      const body = await request.json();
      asked.push(body);
      return body.proof._tag === "Pass" && !isPassGood
        ? Response.json({ _tag: "SignInRefused", reason: "Pass" }, { status: 403 })
        : Response.json({
            value: VALUES[body.ref],
            ...(body.proof._tag === "Pass" ? {} : { pass: { pass: "once", lasts: 120_000 } }),
          });
    };
  });
});
beforeEach(() => {
  asked = [];
  isPassGood = true;
  now = [
    { ref: ADMIN, ...here, username: "mira" },
    { ref: TOKEN, ...here },
  ];
});
const show = async (name: string) => {
  app.say(name, "idle", showing(BOTH));
  await app.open(name);
  await app.sees("forge-admin");
};
const prove = async () => {
  await app.fill("Your Loft password", "correct horse");
  await app.press("Continue");
};

it("asks for a value only as somebody wants to see it, and takes it away again", async () => {
  await show("shown");
  await app.sees("mira");
  await app.sees("To sign in at the forge");
  await app.press("Show the password of forge-admin");
  expect(asked).toEqual([]);
  await prove();
  await app.sees("harbour-admin-42");
  expect(asked).toMatchObject([{ ref: ADMIN, card: "card", proof: { _tag: "Password" } }]);
  await app.press("Hide the password of forge-admin");
  await app.misses("harbour-admin-42");
  expect(document.documentElement.outerHTML).not.toContain("harbour-");
});

it("asks for no second proof on the same card, until the server wants one", async () => {
  await show("passed");
  await app.press("Show the password of forge-admin");
  await prove();
  await app.sees("harbour-admin-42");
  await app.press("Show the value of forge-token");
  await app.sees("harbour-token-43");
  expect(asked.map(({ proof }) => proof._tag)).toEqual(["Password", "Pass"]);
  await app.press("Hide the value of forge-token");
  isPassGood = false;
  await app.press("Show the value of forge-token");
  await app.sees("Confirm again that it's you");
  await app.press("Show the value of forge-token");
  await prove();
  await app.sees("harbour-token-43");
});

it("says of one that is gone, or has another value, and offers nothing of what is gone", async () => {
  now = [
    { ref: ADMIN, state: "gone", hasValue: false, hasCode: false },
    { ref: TOKEN, ...here, changedAt: Date.now() },
  ];
  await show("gone");
  await app.sees("It's no longer in the keychain.");
  await app.sees("Its value was changed after this");
  expect(app.buttonsSaying("Show")).toHaveLength(1);
});

it("keeps what the agent has said of one that was only for the thread, as it moves to the keychain", async () => {
  now = [{ ref: TRIAL, ...here, username: "mira", isOfThread: true }];
  app.say("kept", "idle", showing([{ ref: TRIAL, kind: "login" }]));
  await app.open("kept");
  await app.press("Keep for good…");
  const field = await app.fill("Reads issues of the site's repository", "");
  expect(field.defaultValue).toBe("Admin of the trial");
});
