import { secretId } from "@loft/domain/Secret";
import type { PluginId } from "@loft/domain/Plugin";
import type { Subscription } from "@loft/domain/Subscription";
import type { Proof } from "@loft/plugin/Proof";
import type { ListedHook, Shows, TimedSignature } from "@loft/plugin/server/Hook";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

import { brokenIf, ELSEWHERE, hashesOf, SHOWN } from "./Found.ts";
import type { Found } from "./Found.ts";

type Opened = ReadonlyMap<string, Option.Option<Redacted.Redacted>>;

const PROOFS = {
  Address: "Its address. Anyone who knows it can run this",
  Signature: "Its address and the secret that signs requests",
  TimedSignature: "Its address and the secret that signs requests",
  Token: "Its address and the token that requests must include",
} as const satisfies Record<Exclude<Shows["_tag"], "Proof"> | Proof["_tag"] | TimedSignature["_tag"], string>;

/** Addresses of plugins. */
export const pluginHooksFound = (hooks: ReadonlyArray<ListedHook & { readonly plugin: PluginId }>) =>
  Effect.forEach(
    hooks,
    Effect.fnUntraced(function* ({ plugin, id, kindName, name, shows, page = plugin, row, createdAt, uses }) {
      const secret = shows._tag === "Proof" ? shows.secret : undefined;
      const place = { page, row };
      const found: Found = {
        hashes: yield* hashesOf(secret === undefined ? [] : Option.toArray(secret)),
        secret: {
          ...ELSEWHERE,
          id: secretId("webhook", id),
          kind: "webhook",
          name,
          description: PROOFS[shows._tag === "Proof" ? shows.proof._tag : "Address"],
          place,
          createdAt,
          users: [{ kind: kindName, name, place, needsIt: true, holdsIt: false, problem: null }],
          uses: uses
            .slice(0, SHOWN)
            .map(({ at, threadId }) => ({ by: "request", at: "", threadId, first: at, last: at, count: 1 })),
          troubles: brokenIf(secret !== undefined && Option.isNone(secret)),
        },
      };
      return found;
    }),
  );

/** What MCP servers sign events with. */
export const eventHooksFound = (subscriptions: ReadonlyArray<Subscription>, opened: Opened): ReadonlyArray<Found> =>
  subscriptions.flatMap(({ id, server, event, threadId, events, lastEventAt, createdAt }): ReadonlyArray<Found> => {
    const secret = opened.get(id);
    const place = { page: "events", row: null } as const;
    const name = `${event} of ${server}`;
    return secret === undefined
      ? []
      : [
          {
            hashes: [],
            secret: {
              ...ELSEWHERE,
              id: secretId("webhook", id),
              kind: "webhook",
              name,
              description: "The secret the MCP server signs events with",
              place,
              createdAt,
              users: [{ kind: "Event", name, place, needsIt: true, holdsIt: false, problem: null }],
              uses:
                lastEventAt === null
                  ? []
                  : [{ by: "request", at: server, threadId, first: createdAt, last: lastEventAt, count: events }],
              troubles: brokenIf(Option.isNone(secret)),
            },
          },
        ];
  });
