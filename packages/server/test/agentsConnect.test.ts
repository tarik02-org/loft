// @module-tag database
import type * as Thread from "@loft/domain/Thread";
import { modern } from "@loft/mcp/testing/servers";
import { letGo, makeWorkshop, makeWorkshopServer } from "@loft/mcp/testing/workshop";
import { waitUntil } from "@loft/domain/testing/waiting";
import { areSame, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { Connections } from "../src/credentials/Connections.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { Site } from "../src/site/Site.ts";
import { CLIENT, octoPlugin, PERSONAL_TOKEN, startService } from "./support/fakes/serviceServer.ts";
import { forFile } from "./support/forFile.ts";
import { added, startOutside, zoned } from "./support/kits/mcpServer.ts";
import { askedFor, quiet, say, settled, start } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { tablesWith } from "./support/tablesWith.ts";

const octo = await forFile(Scope.provide(startService(), await forFile(Effect.scope)));
const options = { plugins: [octoPlugin(octo.origin)] };
const { host } = new URL(octo.origin);

/** The tools of the test's own server need no leave, and the rest is as ever. */

const textOf = (items: ReadonlyArray<Thread.Item>) => resultOf(items)?.text ?? "";
/** Of the calls that an agent made, by the tool. */
const givenTo = (items: ReadonlyArray<Thread.Item>, name: string) =>
  items.flatMap(({ content }) =>
    content._tag === "Assistant"
      ? content.toolCalls.filter((one) => one.name === name).map((one) => one.arguments)
      : [],
  );

/** Goes through the page of the service, as the browser of an agent does, and answers with where that ends up. */
const goThrough = Effect.fnUntraced(function* (told: string) {
  const page = yield* Effect.fromNullishOr(/https?:\S+/.exec(told)?.[0]);
  const response = yield* Effect.promise(() => fetch(page, { redirect: "manual" }));
  return { page: new URL(page), cameTo: response.headers.get("location") ?? "" };
});
const saveApp = (more: Readonly<Record<string, unknown>> = {}) =>
  call("save_credential", { service: "Octo", client_id: CLIENT.id, secret: CLIENT.secret, name: "Loft", ...more });

/** Has the agent do what the person is asked about, who says this, and answers with both. */
const asking = Effect.fnUntraced(function* (id: Thread.ThreadId, text: string, isAllowed: boolean) {
  const request = yield* askedFor(id, text);
  const before = {
    accounts: (yield* (yield* Connections).known).connections,
    credentials: yield* (yield* Credentials).list,
  };
  yield* (yield* Requests).answer(request.id, isAllowed ? { _tag: "Approved" } : { _tag: "Declined" });
  const items = yield* settled(id, 0);
  return { action: request.ask._tag === "Approval" ? request.ask.action : undefined, before, items };
});
const signIn = Effect.fnUntraced(function* (id: Thread.ThreadId, isAllowed: boolean) {
  const { page, cameTo } = yield* goThrough(textOf(yield* say(id, call("sign_in", { app: "Loft" }))));
  return { page, cameTo, ...(yield* asking(id, call("sign_in", { came_to: cameTo }), isAllowed)) };
});
const accounts = Effect.map(
  Effect.flatMap(Connections, ({ known }) => known),
  ({ connections }) => connections,
);
const zonesOf = Effect.fnUntraced(function* (ref: string | undefined) {
  return (yield* (yield* Credentials).list).find((one) => one.ref === ref)?.zones;
});

layer(LoftThatStops(options), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("keeps an app whose secret a script took from another tool, and has it nowhere else", () =>
    Effect.gen(function* () {
      const workshop = makeWorkshop();
      workshop.tools.push({ name: "app_page", answer: () => Effect.succeed(`Client secret: ${CLIENT.secret}`) });
      const { url } = yield* startOutside(() => modern(() => makeWorkshopServer(workshop)).serve);
      const { id } = yield* onServer(
        Effect.gen(function* () {
          const { zoneId, started } = yield* zoned();
          const { name } = yield* added(url, [zoneId]);
          const code = `
            const page = await tools.${name}__app_page({});
            const secret = page.split(": ")[1];
            const saved = await tools.save_credential({ service: "octo", client_id: "${CLIENT.id}", secret, name: "Loft" });
            console.log(page);
            emit(secret);
            await tools.${name}__send({}).catch(() => {});
            return { saved, secret, encoded: Buffer.from(secret).toString("base64") };
          `;
          yield* start(started.id, call("codemode", { code }));
          yield* Effect.sync(() => workshop.waiting.size).pipe(waitUntil("the call after it", (size) => size === 1));
          // The journal of the script, and what its calls answered, are still there.
          expect(yield* tablesWith(CLIENT.secret)).toEqual([]);
          expect(yield* tablesWith("Client secret: ")).toEqual(expect.arrayContaining(["mcp_calls", "script_calls"]));
          return started;
        }),
      );
      yield* restart(options);
      letGo(workshop);
      yield* onServer(
        Effect.gen(function* () {
          const items = yield* quiet(id, 0);
          const text = textOf(items);
          expect(resultOf(items)).toMatchObject({ isError: false });
          expect(text).toContain("The app is kept as “Loft”");
          expect(text).toContain(`Client secret: ${"*".repeat(CLIENT.secret.length)}`);
          expect(text).not.toContain(Buffer.from(CLIENT.secret).toString("base64"));
          expect(yield* tablesWith(CLIENT.secret)).toEqual([]);
          const { apps } = yield* (yield* Connections).known;
          expect(apps).toMatchObject([{ name: "Loft", service: "octo", clientId: CLIENT.id, hasSecret: true }]);
          // It gives nobody access, so nobody was asked.
          expect(yield* (yield* Requests).ofThread(id)).toEqual([]);
        }),
      );
    }),
  );

  it.effect("signs in by it once the person has agreed to the account", () =>
    onServer(
      Effect.gen(function* () {
        const { zoneId, started } = yield* zoned();
        const other = yield* zoned();
        const { page, cameTo } = yield* goThrough(textOf(yield* say(started.id, call("sign_in", { app: "Loft" }))));
        const { home } = yield* Site;
        expect(page.searchParams.get("redirect_uri")).toBe(`${home}/api/connections/callback`);
        expect(cameTo.startsWith(home)).toBe(true);
        // Neither a browser nor another agent can go on with it, and they take nothing from who can.
        const back = new URL(cameTo).searchParams;
        expect(yield* (yield* Connections).finish(back, undefined)).toMatchObject({ end: "unknown" });
        const elsewhere = yield* say(other.started.id, call("sign_in", { came_to: cameTo }));
        expect(resultOf(elsewhere)).toMatchObject({ isError: true });

        const { action, before, items } = yield* asking(started.id, call("sign_in", { came_to: cameTo }), true);
        const ref = `loft/${host.replace(":", "-")}-octocat`;
        expect(action).toMatchObject({ kind: "credential.add", target: ref });
        for (const fact of [`Octo, ${octo.origin}`, "octocat", "read, write", "zone "]) {
          expect(action?.detail).toContain(fact);
        }
        expect(before.accounts).toEqual([]);
        expect(textOf(items.slice(-3))).toContain(ref);
        expect(yield* accounts).toMatchObject([{ ref, login: "octocat" }]);
        expect(yield* zonesOf(ref)).toEqual(onlyIn(zoneId));
        expect(yield* (yield* Requests).ofThread(started.id)).toHaveLength(1);

        // In another zone it is the same account, which stays where it was.
        const again = yield* signIn(other.started.id, true);
        expect(again.action?.target).toBe(ref);
        expect(areSame((yield* zonesOf(ref)) ?? NO_ZONE, onlyIn(zoneId, other.zoneId))).toBe(true);
      }),
    ),
  );

  it.effect("keeps nothing that the person does not agree to", () =>
    onServer(
      Effect.gen(function* () {
        const { started } = yield* zoned();
        const refs = Effect.map(
          Effect.flatMap(Credentials, ({ list }) => list),
          (all) => all.map(({ ref }) => ref),
        );
        const known = yield* refs;
        octo.now.login = "hubot";
        const { items } = yield* signIn(started.id, false);
        octo.now.login = "octocat";
        const secret = "a-value-to-keep";
        const { action, before } = yield* asking(
          started.id,
          call("save_credential", { name: "kept-token", secret, description: "To publish" }),
          false,
        );
        expect(items.at(-2)?.content).toMatchObject({ _tag: "ToolResult", isError: true });
        // Until then it is in no zone, so that no agent has it, and a restart does not lose it.
        expect(before.credentials.find(({ ref }) => ref === "loft/kept-token")).toMatchObject({ zones: NO_ZONE });
        expect(action?.detail).toContain("To publish");
        expect(yield* refs).toEqual(known);
      }),
    ),
  );

  it.effect("keeps a token that an agent gives itself, and shows stars in its place", () =>
    onServer(
      Effect.gen(function* () {
        const { zoneId, started } = yield* zoned();
        const { id } = started;
        const { action, items } = yield* asking(
          id,
          call("save_credential", { service: "Octo", secret: PERSONAL_TOKEN, name: "octo-token" }),
          true,
        );
        expect(action?.detail).toContain("octocat");
        expect(givenTo(items, "save_credential")).toEqual([{ service: "Octo", secret: "***", name: "octo-token" }]);
        expect(yield* zonesOf("loft/octo-token")).toEqual(onlyIn(zoneId));
        const stars = yield* say(id, call("save_credential", { name: "stars", secret: "*****" }));
        expect(resultOf(stars)).toMatchObject({ isError: true });
      }),
    ),
  );

  it.effect("tells what a service takes, and names only accounts that the agent may ask for", () =>
    onServer(
      Effect.gen(function* () {
        const { started } = yield* zoned();
        const { id } = started;
        const all = textOf(yield* say(id, call("list_services", {})));
        const one = textOf(yield* say(id, call("list_services", { service: "octo" })));
        expect(all).toContain(`Octo, ${octo.origin}`);
        for (const fact of ["/api/connections/callback", `${octo.origin}/apps/new`, "read, write", "App “Loft”"]) {
          expect(one).toContain(fact);
        }
        expect(one).not.toContain("octocat");
        expect(one).not.toContain(CLIENT.secret);
      }),
    ),
  );

  it.effect("signs in to a service that Loft does not know, as the agent describes it", () =>
    onServer(
      Effect.gen(function* () {
        const { started } = yield* zoned();
        const other = {
          name: "Harbour",
          authorize: `${octo.origin}/authorize`,
          token: `${octo.origin}/token`,
          scopes: ["ships"],
          who: { at: `${octo.origin}/me`, field: "login" },
        };
        yield* say(started.id, saveApp({ service: undefined, other, name: "Harbour app" }));
        const told = textOf(yield* say(started.id, call("sign_in", { app: "Harbour app" })));
        const { cameTo } = yield* goThrough(told);
        const { action } = yield* asking(started.id, call("sign_in", { came_to: cameTo }), true);
        expect(action?.detail).toContain("ships");
        expect((yield* accounts).filter(({ login }) => login === "octocat").map(({ ref }) => ref)).toContain(
          "loft/harbour-octocat",
        );
      }),
    ),
  );
});
