import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { ServiceId } from "@loft/domain/Connection";
import { TokenId } from "@loft/domain/Auth";
import { credentialRefOf } from "@loft/domain/Credential";
import type { Secret, SecretUse } from "@loft/domain/Secret";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { NO_ZONE, onlyIn } from "@loft/domain/Zones";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as Result from "effect/Result";

import { generateKey } from "../../credentials/sshKeys.ts";
import type { CredentialValue, OAuthValue } from "../../credentials/value.ts";
import { hashSecret } from "../../secrets/token.ts";
import type { CredentialUserHere } from "../users.ts";
import { credentialsFound } from "./credentials.ts";
import type { Opened } from "./credentials.ts";
import { compared } from "./Found.ts";
import { tokensFound } from "./signingIn.ts";

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const zone = (number: number, name: string): Zone => ({
  id: ZoneId.make(`0198c0de-0000-7000-8000-00000000000${number}`),
  name,
  isUsual: number === 1,
  settings: {},
});
const [PIER, SHORE] = [zone(1, "Pier"), zone(2, "Shore")];
const BOTH = onlyIn(PIER.id, SHORE.id);
const [ON_PIER, ON_SHORE] = [
  ThreadId.make("0198c0de-0000-7000-8000-000000000011"),
  ThreadId.make("0198c0de-0000-7000-8000-000000000012"),
];

const REF = credentialRefOf("pier");
const secret = (value: string): CredentialValue => ({ _tag: "Secret", value: Redacted.make(value) });
const one = (more: Partial<Opened> = {}): Opened => ({
  ref: REF,
  kind: "secret",
  description: "",
  zones: onlyIn(PIER.id),
  createdAt: NOW - DAY,
  changedAt: null,
  notRenewed: null,
  threadId: null,
  value: Result.succeed(secret("a value of its own")),
  ...more,
});
const usedAgo = (days: number, threadId: ThreadId | null = null): SecretUse => ({
  by: "command",
  at: "",
  threadId,
  first: NOW - days * DAY,
  last: NOW - days * DAY,
  count: 1,
});
const user = (more: Partial<CredentialUserHere> = {}): CredentialUserHere => ({
  kind: "Environment",
  name: "machine",
  place: { page: "environments", row: null },
  needsIt: true,
  holdsIt: true,
  problem: null,
  way: "server",
  zones: onlyIn(PIER.id),
  ...more,
});
/** Whatever is asked for with an account of a plugin is asked for by threads. */
const account = (problem: string | null = null) =>
  user({ kind: "GitHub account", name: "octocat", way: "threads", zones: null, problem });

const found = Effect.fnUntraced(function* (
  credential: Opened,
  { uses = [], users = [] }: { uses?: ReadonlyArray<SecretUse>; users?: ReadonlyArray<CredentialUserHere> } = {},
) {
  const [here] = yield* credentialsFound([credential], {
    used: new Map([[credential.ref, uses]]),
    grants: [],
    usersOf: () => users,
    zones: [PIER, SHORE],
    zonesOfThreads: new Map([
      [ON_PIER, PIER.id],
      [ON_SHORE, SHORE.id],
    ]),
    now: NOW,
  });
  return yield* Effect.fromNullishOr(here);
});
const kindsOf = ({ secret: { troubles } }: { readonly secret: Secret }) => troubles.map(({ kind }) => kind);
const kinds = (...of: Parameters<typeof found>) => Effect.map(found(...of), kindsOf);
const textsOf = ({ troubles }: Secret) => troubles.map(({ text }) => text);

/** What is wrong with a token that ends then, which nobody renews if nothing else is said. */
const tokenEnding = (expiresAt: number | null, more: Partial<OAuthValue> = {}) =>
  kinds(
    one({
      kind: "oauth",
      value: Result.succeed({
        _tag: "OAuth",
        accessToken: Redacted.make("access"),
        refreshToken: null,
        expiresAt,
        renewal: { _tag: "Nobody" },
        ...more,
      }),
    }),
  );
const named = (name: string, value: CredentialValue) =>
  found(one({ ref: credentialRefOf(name), value: Result.succeed(value) }));
const login = (password: string): CredentialValue => ({
  _tag: "Login",
  username: "mira",
  password: Redacted.make(password),
});

layer(NodeCrypto.layer)("what is found of credentials", (it) => {
  it.effect("tells of what ran out, and of what will within a week, where nobody renews it", () =>
    Effect.gen(function* () {
      expect([
        yield* tokenEnding(NOW - 1000),
        yield* tokenEnding(NOW + 2 * DAY),
        yield* tokenEnding(NOW + 30 * DAY),
        yield* tokenEnding(null),
      ]).toEqual([["over"], ["ending"], [], []]);
      const grant = {
        service: ServiceId.make("octo"),
        address: "https://octo.example",
        tokenUrl: "https://octo.example/token",
        clientId: "loft",
        secretIn: "post",
        rotates: true,
      } as const;
      const refreshToken = Redacted.make("refresh");
      const service = (over: string | null) => ({ refreshToken, renewal: { _tag: "Service", grant, over } }) as const;
      expect(yield* tokenEnding(NOW - 1000, service(null))).toEqual([]);
      expect(yield* tokenEnding(NOW + 30 * DAY, service("It was taken back"))).toEqual(["over"]);
    }),
  );

  it.effect("tells what nothing uses, but not of one that was only just added", () =>
    Effect.gen(function* () {
      const old = one({ createdAt: NOW - 300 * DAY });
      expect([
        yield* kinds(one()),
        yield* kinds(one({ createdAt: NOW - 30 * DAY })),
        yield* kinds(old, { uses: [usedAgo(200)] }),
        yield* kinds(old, { uses: [usedAgo(1), usedAgo(200)] }),
        // It is chosen somewhere, and may be needed any day.
        yield* kinds(old, { users: [user()] }),
        // A policy that speaks of it does not use it.
        yield* kinds(old, { users: [user({ way: "policy", needsIt: false, zones: null })] }),
      ]).toEqual([[], ["unused"], ["idle"], [], [], ["unused"]]);
    }),
  );

  it.effect("compares its zones with where it is used", () =>
    Effect.gen(function* () {
      const [nowhere, wide] = [one({ zones: NO_ZONE }), one({ zones: BOTH })];
      expect(yield* kinds(nowhere)).toEqual(["noZone"]);
      // The server alone uses it, which needs no zone; threads cannot use an account of what is in none.
      expect(yield* kinds(nowhere, { users: [user()] })).toEqual([]);
      const both = yield* found(nowhere, { users: [user(), account()] });
      expect(both.secret.troubles).toEqual([
        { kind: "noZone", text: "It isn't in any zone, so no thread can use octocat." },
      ]);
      const more = yield* found(wide, { users: [user()] });
      expect(kindsOf(more)).toEqual(["moreZones"]);
      expect(textsOf(more.secret)[0]).toContain("Threads of Shore can also ask for it");
      expect(yield* kinds(wide, { uses: [usedAgo(0, ON_PIER)] })).toEqual(["moreZones"]);
      expect(yield* kinds(wide, { uses: [usedAgo(0, ON_PIER), usedAgo(0, ON_SHORE)] })).toEqual([]);
      expect(yield* kinds(wide, { users: [user(), account()] })).toEqual([]);
      // That of one conversation is in no zone, as it is for no other.
      const own = yield* found(one({ zones: NO_ZONE, threadId: ON_PIER }));
      expect(own.secret).toMatchObject({ isOfThread: true, zones: null, troubles: [] });
    }),
  );

  it.effect("tells why something is not let in with it, unless it is over or does not open anyway", () =>
    Effect.gen(function* () {
      const users = [account("The token was refused")];
      const refused = yield* found(one(), { users });
      expect(refused.secret.troubles).toEqual([
        { kind: "refused", text: "GitHub account octocat: The token was refused" },
      ]);
      const closed = one({ value: Result.fail({ message: "It does not open" }), notRenewed: "The service was away" });
      const { secret: unreadable, hashes } = yield* found(closed, { users });
      expect(unreadable.troubles).toEqual([{ kind: "unreadable", text: "It does not open" }]);
      expect(hashes).toEqual([]);
      expect(yield* kinds(one({ notRenewed: "The service was away" }))).toEqual(["notRenewed"]);
    }),
  );

  it.effect("tells which have the same value, also when one is a token for Loft itself", () =>
    Effect.gen(function* () {
      const key = generateKey(credentialRefOf("key"));
      const token = "loft-token-0123456789";
      const tokens = tokensFound(
        [
          {
            id: TokenId.make("0198c0de-0000-7000-8000-000000000021"),
            name: "backup script",
            limits: null,
            createdAt: NOW,
            usedAt: NOW,
            expiresAt: null,
            leadsTo: null,
          },
        ],
        new Map([["0198c0de-0000-7000-8000-000000000021", yield* hashSecret(token)]]),
        NOW,
      );
      const all = compared([
        yield* named("first", secret("the-very-same-value")),
        yield* named("second", login("the-very-same-value")),
        yield* named("copy", secret(token)),
        // The comment of a key is no part of it.
        yield* named("key", key),
        yield* named("key-again", { ...key, publicKey: key.publicKey.replace("loft/key", "another") }),
        // Many have a short one, or none.
        yield* named("short", secret("true")),
        yield* named("short-too", secret("true")),
        yield* named("empty", login("")),
        yield* named("empty-too", login("")),
        ...tokens,
      ]);
      expect(all.map((each) => [each.name, textsOf(each)])).toEqual([
        ["loft/first", ["It has the same value as loft/second."]],
        ["loft/second", ["It has the same value as loft/first."]],
        ["loft/copy", ["It has the same value as backup script."]],
        ["loft/key", ["It has the same value as loft/key-again."]],
        ["loft/key-again", ["It has the same value as loft/key."]],
        ["loft/short", []],
        ["loft/short-too", []],
        ["loft/empty", []],
        ["loft/empty-too", []],
        ["backup script", ["It has the same value as loft/copy."]],
      ]);
    }),
  );

  it.effect("has what is broken go first", () =>
    Effect.gen(function* () {
      const { secret: idle } = yield* found(one());
      const troubles = [
        { kind: "unused", text: "Nothing uses it" },
        { kind: "over", text: "It has expired" },
      ] as const;
      const [sorted] = compared([{ hashes: [], secret: { ...idle, troubles } }]);
      expect(sorted?.troubles.map(({ kind }) => kind)).toEqual(["over", "unused"]);
    }),
  );
});
