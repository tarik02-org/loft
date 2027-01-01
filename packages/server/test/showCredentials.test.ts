// @module-tag database
import { CredentialRef, credentialRefOf, StoreName } from "@loft/domain/Credential";
import { CardId } from "@loft/domain/CredentialCard";
import { ModelId } from "@loft/domain/Model";
import { PluginId } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { PasswordPlaces } from "@loft/plugin/server/PasswordPlaces";
import type { PasswordPlace } from "@loft/plugin/server/PasswordPlaces";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import { beforeEach, expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { makeProject } from "../src/actions/makeProject.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Credentials } from "../src/credentials/Credentials.ts";
import { GivenCredentials } from "../src/credentials/GivenCredentials.ts";
import type { CredentialValue } from "../src/credentials/value.ts";
import { makeCardNow } from "../src/keychain/cardNow.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { Threads } from "../src/threads/Threads.ts";
import { askedFor, say, settled, thread, zone } from "./support/loft/acting.ts";
import { reaching, tellAs } from "./support/kits/outsideAccess.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { call, resultOf } from "./support/plain.ts";
import { ofCredential, projectSays } from "./support/policies.ts";
import { tablesWith } from "./support/tablesWith.ts";
import { lastPosition } from "./support/threads.ts";
import { use } from "./support/tools.ts";

const VALUE = "shown-9f/Zx+81kQwErTy";
const SHOP = CredentialRef.make("vault/shop");
let vaultZones: ReadonlyArray<ZoneId> = [];
/** What the vault knows its login by. */
let itemId = "first";
beforeEach(() => {
  itemId = "first";
});
const vault: PasswordPlace = {
  name: StoreName.make("vault"),
  title: "Vault",
  zones: Effect.sync(() => onlyIn(...vaultZones)),
  credentials: Effect.sync(() => [
    { kind: "login" as const, ref: SHOP, id: itemId, username: "mira", description: "", sites: [], hasCode: true },
  ]),
  open: () => Effect.succeed({ _tag: "Login", username: "mira", password: Redacted.make(VALUE) } as const),
  codeNow: () => Effect.undefined,
};

let made = 0;
const kept = Effect.fnUntraced(function* (
  zoneIds: ReadonlyArray<ZoneId>,
  value: CredentialValue = { _tag: "Secret", value: Redacted.make(VALUE) },
) {
  made += 1;
  const ref = credentialRefOf(`shown-${made}`);
  yield* (yield* Credentials).create({ ref, description: "", zones: onlyIn(...zoneIds) }, value);
  return ref;
});
const inZone = Effect.gen(function* () {
  const { id: zoneId } = yield* zone;
  return { zoneId, ...(yield* thread([], null, zoneId)) };
});
const show = (id: ThreadId, ...names: ReadonlyArray<string>) =>
  use(id, "show_credentials", { credentials: names.map((name) => ({ name })) });
/** Has the agent keep one, and the person agree. */
const keeping = Effect.fnUntraced(function* (id: ThreadId, tool: string, input: Record<string, unknown>) {
  const request = yield* askedFor(id, call(tool, input));
  yield* (yield* Requests).answer(request.id, { _tag: "Approved" });
  return { ask: JSON.stringify(request.ask), result: resultOf(yield* settled(id, 0)) };
});
const found = Effect.fnUntraced(function* (ref: string) {
  return (yield* (yield* Credentials).list).find((one) => one.ref === ref);
});

layer(
  LoftTest({
    plugins: [ServerPlugin.make({ id: "vault", name: "Vault", description: "", layer: PasswordPlaces.add(vault) })],
  }),
  { excludeTestServices: true, timeout: "1 minute" },
)((it) => {
  it.effect("tells of one that is out of reach, or denied, as of one that does not exist", () =>
    Effect.gen(function* () {
      const { id, zoneId, projectId } = yield* inZone;
      const [here, denied, elsewhere] = [yield* kept([zoneId]), yield* kept([zoneId]), yield* kept([(yield* zone).id])];
      yield* projectSays(projectId, ofCredential(denied, "never"));
      const answers = yield* Effect.forEach([elsewhere, denied, "loft/never-was"], (name) =>
        Effect.map(show(id, here, name), ({ text, isError }) => ({ text: text.replace(name, "it"), isError })),
      );
      expect(new Set(answers.map(({ text }) => text)).size).toBe(1);
      expect(answers.map(({ isError }) => isError)).toEqual([true, true, true]);
      const shown = yield* show(id, here);
      expect(shown.isError).toBe(false);
      expect(shown.text).not.toContain(VALUE);
      // It asks nobody for leave.
      expect(yield* (yield* Requests).ofThread(id)).toEqual([]);
    }),
  );

  it.effect("shows nothing at the word of somebody outside, and says not even whether there is one", () =>
    Effect.gen(function* () {
      const { id, projectId, zoneId } = yield* inZone;
      const ref = yield* kept([zoneId]);
      const who = yield* reaching([{ projectId }]);
      const asked = (name: string) =>
        Effect.map(tellAs(who, id, call("show_credentials", { credentials: [{ name }] })), resultOf);
      const [there, none] = [yield* asked(ref), yield* asked("loft/never-was")];
      expect(there).toMatchObject({ isError: true });
      expect(there?.cards).toBeUndefined();
      expect(there?.text).toBe(none?.text);
      // The person's own word is enough again.
      expect((yield* show(id, ref)).isError).toBe(false);
    }),
  );

  it.effect("shows no sign-in to a service, whose token is for Loft alone", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      const ref = yield* kept([zoneId], {
        _tag: "OAuth",
        accessToken: Redacted.make(VALUE),
        refreshToken: null,
        expiresAt: null,
        renewal: { _tag: "Nobody" },
      });
      expect(yield* show(id, ref)).toMatchObject({ isError: true });
    }),
  );

  it.effect("shows what a vault has, and says when the name is of another entry there", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      vaultZones = [zoneId];
      const items = yield* say(id, call("show_credentials", { credentials: [{ name: SHOP }] }));
      const [card] = resultOf(items)?.cards ?? [];
      if (card === undefined) {
        throw new Error("There is no card");
      }
      const cardNow = yield* makeCardNow();
      const now = yield* cardNow(card.id);
      itemId = "second";
      expect(now).toEqual([
        { ref: SHOP, state: "here", hasValue: true, hasCode: true, keptIn: "Vault", username: "mira" },
      ]);
      expect(yield* cardNow(card.id)).toMatchObject([{ ref: SHOP, state: "gone" }]);
      expect(yield* tablesWith(VALUE)).toEqual([]);
    }),
  );

  it.effect("has a script show some too, and the card stands at the script", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      const ref = yield* kept([zoneId]);
      const code = `// Shows it\nreturn await tools.show_credentials({ credentials: [{ name: "${ref}" }] });`;
      const result = resultOf(yield* say(id, call("codemode", { code })));
      expect(result?.cards).toMatchObject([{ credentials: [{ ref, kind: "secret" }] }]);
    }),
  );

  it.effect("has the agent say in a chat that the card is in Loft, with a link", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      const ref = yield* kept([zoneId]);
      const threads = yield* Threads;
      const place = { plugin: PluginId.make("chat"), key: "launches", name: "#launches in Slack" };
      const before = yield* lastPosition(id);
      const text = call("show_credentials", { credentials: [{ name: ref }] });
      yield* threads.enqueue(id, { source: "user", text, place, via: { name: "Slack" } });
      yield* (yield* AgentRunner).wake(id);
      const told = resultOf(yield* settled(id, before))?.text;
      expect(told).toContain("not in #launches in Slack");
      expect(told).toContain(`(loft:thread/${id})`);
      expect((yield* show(id, ref)).text).not.toContain("loft:thread/");
    }),
  );

  it.effect("keeps a new one for the conversation alone if the agent says so, and asks about its use there", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      const { id: beside } = yield* thread([], null, zoneId);
      const saved = yield* keeping(id, "save_credential", {
        name: "forge-admin",
        username: "mira",
        secret: VALUE,
        kept_for: "conversation",
      });
      const madeHere = yield* keeping(id, "make_credential", {
        kind: "token",
        name: "forge-hook",
        kept_for: "conversation",
      });
      const refs = [credentialRefOf("forge-admin"), credentialRefOf("forge-hook")] as const;
      expect([saved.ask, madeHere.ask].map((ask) => ask.includes("Only this thread"))).toEqual([true, true]);
      expect(yield* found(refs[0])).toMatchObject({ threadId: id, zones: NO_ZONE });
      expect(yield* found(refs[1])).toMatchObject({ threadId: id, zones: NO_ZONE });
      expect((yield* show(id, ...refs)).isError).toBe(false);
      expect((yield* show(beside, refs[0])).isError).toBe(true);
      expect((yield* use(beside, "list_credentials")).text).not.toContain("forge-");
      // It is no leave to use it, as one that the person gives is.
      expect((yield* use(id, "list_credentials")).text).toContain("- loft/forge-admin (login)");
      expect([...(yield* (yield* GivenCredentials).here(id))]).toEqual([]);

      const keychain = yield* makeKeychain();
      yield* keychain.move(refs[0], { _tag: "Zones", zones: onlyIn(zoneId) }, "Of the forge");
      expect((yield* show(beside, refs[0])).isError).toBe(false);
    }),
  );

  it.effect("goes on to show what it did in a thread that becomes a project, with what is only for that", () =>
    Effect.gen(function* () {
      const { id, projectId } = yield* inZone;
      const threads = yield* Threads;
      const { id: other } = yield* threads.start("user", {
        place: { projectId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: "beside", attachmentIds: [] },
      });
      yield* (yield* AgentRunner).wake(other);
      yield* settled(other, 0);
      const ref = yield* kept([]);
      yield* (yield* Credentials).keepFor(ref, { threadId: id });
      const items = yield* say(id, call("show_credentials", { credentials: [{ name: ref }] }));
      const [card] = yield* Effect.fromNullishOr(resultOf(items)?.cards);
      const own = yield* makeProject(id);
      expect(own.id).not.toBe(projectId);
      expect((yield* threads.get(id)).projectId).toBe(own.id);
      expect(card).toBeDefined();
      const cardNow = yield* makeCardNow();
      expect(yield* cardNow(card?.id ?? CardId.make(""))).toMatchObject([{ ref, state: "here", isOfThread: true }]);
      expect((yield* show(id, ref)).isError).toBe(false);
      expect((yield* show(other, ref)).isError).toBe(true);
    }),
  );

  it.effect("keeps one for the zone without a word on it, and none in a vault or of a service for a thread", () =>
    Effect.gen(function* () {
      const { id, zoneId } = yield* inZone;
      yield* keeping(id, "save_credential", { name: "for-all", secret: VALUE });
      expect(yield* found("loft/for-all")).toMatchObject({ threadId: null, zones: onlyIn(zoneId) });
      const refused = [
        yield* use(id, "make_credential", {
          kind: "token",
          name: "in-vault",
          kept_in: "vault",
          kept_for: "conversation",
        }),
        yield* use(id, "save_credential", { service: "GitHub", secret: VALUE, kept_for: "conversation" }),
      ];
      expect(refused.map(({ isError }) => isError)).toEqual([true, true]);
    }),
  );
});
