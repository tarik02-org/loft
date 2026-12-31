import { uuid } from "@loft/database/Store";
import type { PluginId } from "@loft/domain/Plugin";
import type { Underway } from "@loft/plugin/host/underway";
import type { HookAddress, HookAnswer, PluginHook, Refusals, Shows } from "@loft/plugin/server/Hook";
import * as ByteSize from "effect/ByteSize";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Match from "effect/Match";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Digest from "effect/crypto/Digest";
import type * as Mac from "effect/crypto/Mac";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { isProven } from "../secrets/proof.ts";
import type { OPEN_HOOKS } from "../site/openRoutes.ts";

/** The longest body, whatever a plugin says, and how long it may take to come: the connection is dropped then. */
const LONGEST = ByteSize.mebibytes(1);
const BODY_COMES_WITHIN = "10 seconds";
/** How many requests are read and answered at once, for one address and for all of them. */
const AT_ONCE = { each: 8, all: 32 };
/** How long those that are turned away are counted before the plugin is told. */
const COUNTED_FOR = "5 seconds";

const status = (code: number) => HttpServerResponse.empty({ status: code });
/** The same for whatever is not there: nobody learns which names, keys and plugins there are. */
const NOT_THERE = status(404);

const encodeTold = HttpServerResponse.schemaJson(Schema.JsonObject);
const encodeSaid = HttpServerResponse.schemaJson(Schema.Json);
const readQuery = HttpServerRequest.schemaSearchParams(Schema.Record(Schema.String, Schema.String));

const responseOf = (answer: HookAnswer) =>
  Match.valueTags(answer, {
    Taken: ({ told }) => Effect.orDie(encodeTold(told, { status: 202 })),
    Ignored: () => Effect.succeed(status(204)),
    Said: ({ body }) => (body === undefined ? Effect.succeed(status(200)) : Effect.orDie(encodeSaid(body))),
    Later: () => Effect.succeed(status(503)),
    Unreadable: () => Effect.succeed(status(400)),
    TooMany: () => Effect.succeed(status(429)),
  });

interface Taken {
  readonly plugin: PluginId;
  readonly hook: PluginHook;
  readonly counted: ReturnType<Underway["of"]>["counted"];
}

/**
 * Answers requests to the addresses of plugins, which come from anybody. `docs/plugins/outside.md` has what they learn
 * and cost.
 */
export const makeHooks = Effect.fn("makeHooks")(function* (open: typeof OPEN_HOOKS) {
  const crypto = yield* Effect.context<Digest.Digest | Mac.Mac>();
  const scope = yield* Effect.scope;
  const byName = new Map<string, Taken>();

  /** By address, those that are read or answered now. Only one that is there can have any. */
  const busy = new Map<string, number>();
  const enter = (address: string) =>
    Effect.sync(() => {
      const here = busy.get(address) ?? 0;
      const all = [...busy.values()].reduce((sum, count) => sum + count, 0);
      const isIn = here < AT_ONCE.each && all < AT_ONCE.all;
      if (isIn) {
        busy.set(address, here + 1);
      }
      return isIn;
    });
  const leave = (address: string) =>
    Effect.sync(() => {
      const left = (busy.get(address) ?? 0) - 1;
      if (left > 0) {
        busy.set(address, left);
      } else {
        busy.delete(address);
      }
    });

  /** By address, those that were turned away since the plugin was told last. */
  const turnedAway = new Map<string, Refusals & Pick<HookAddress, "refused">>();
  const tell = (address: string) =>
    Effect.suspend(() => {
      const counted = turnedAway.get(address);
      turnedAway.delete(address);
      return counted === undefined
        ? Effect.void
        : counted.refused({ unproven: counted.unproven, tooMany: counted.tooMany, at: counted.at });
    });
  /** Whoever sends many makes one row change now and then. */
  const count = Effect.fnUntraced(function* (
    address: string,
    { refused }: HookAddress,
    why: Exclude<keyof Refusals, "at">,
  ) {
    const at = yield* Clock.currentTimeMillis;
    const before = turnedAway.get(address);
    const { unproven, tooMany } = before ?? { unproven: 0, tooMany: 0 };
    const counted = { unproven, tooMany, at, refused };
    turnedAway.set(address, { ...counted, [why]: counted[why] + 1 });
    if (before === undefined) {
      yield* Effect.sleep(COUNTED_FOR).pipe(Effect.andThen(tell(address)), Effect.forkIn(scope));
    }
  });

  const isShown = (shows: Shows, sent: Parameters<typeof isProven>[2]) =>
    shows._tag === "Address"
      ? Effect.succeed(true)
      : Option.match(shows.secret, {
          onNone: () => Effect.succeed(false),
          onSome: (secret) => Effect.provideContext(isProven(shows.proof, secret, sent), crypto),
        });

  /** Reads a request to an address that there is, and lets the plugin answer if it shows what it has to. */
  const answered = Effect.fnUntraced(function* ({ shows, receive }: HookAddress, longest: number) {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const body = yield* request.arrayBuffer.pipe(
      Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.min(ByteSize.bytes(longest), LONGEST)),
      Effect.timeoutOption(BODY_COMES_WITHIN),
      Effect.result,
    );
    if (Result.isFailure(body)) {
      const { reason } = body.failure;
      if (reason._tag === "RequestParseError" && reason.reason === "BodyTooLarge") {
        return "tooLong" as const;
      }
      // Its message has the address, which is a secret.
      yield* Effect.logDebug("A request to a plugin was not read", { reason: reason._tag });
      return "broken" as const;
    }
    if (Option.isNone(body.success)) {
      return "late" as const;
    }
    const sent = { headers: request.headers, body: new Uint8Array(body.success.value) };
    if (!(yield* isShown(shows, sent))) {
      return "unproven" as const;
    }
    const query = yield* Effect.option(readQuery);
    return Option.isNone(query)
      ? ({ _tag: "Unreadable" } satisfies HookAnswer)
      : yield* receive({ ...sent, query: query.value });
  });

  return {
    /** Has a plugin answer under a name, for as long as it runs. */
    take: Effect.fnUntraced(function* (
      plugin: PluginId,
      hook: PluginHook,
      counted: ReturnType<Underway["of"]>["counted"],
    ): Effect.fn.Return<void, never, Scope.Scope> {
      const { name } = hook;
      if (open.get(name) !== plugin) {
        return yield* Effect.die(new Error(`The list of open routes has no address ${name} for ${plugin}`));
      }
      return yield* Effect.acquireRelease(
        Effect.sync(() => {
          byName.set(name, { plugin, hook, counted });
        }),
        () =>
          Effect.suspend(() => {
            byName.delete(name);
            return Effect.forEach(
              [...turnedAway.keys()].filter((address) => address.startsWith(`${name}/`)),
              tell,
              { discard: true },
            );
          }),
      );
    }),

    answer: Effect.fn("Hooks.answer")(function* (name: string, key: string) {
      const taken = byName.get(name);
      // In one spelling alone, or somebody would have the places of an address once for each: `uuid` takes no capitals.
      const found = taken === undefined || uuid(key) === null ? undefined : yield* taken.hook.find(key);
      if (taken === undefined || found === undefined) {
        return NOT_THERE;
      }
      const address = `${name}/${key}`;
      return yield* Effect.acquireUseRelease(
        enter(address),
        Effect.fnUntraced(function* (isIn) {
          const answer = isIn
            ? yield* taken.counted("a request from outside", answered(found, taken.hook.longest))
            : ({ _tag: "TooMany" } satisfies HookAnswer);
          switch (answer) {
            case "late":
              return status(408);
            case "tooLong":
              return status(413);
            case "broken":
              return status(400);
            case "unproven":
              yield* count(address, found, "unproven");
              return status(401);
            default:
              yield* answer._tag === "TooMany" ? count(address, found, "tooMany") : Effect.void;
              return yield* responseOf(answer);
          }
        }),
        (isIn) => (isIn ? leave(address) : Effect.void),
      ).pipe(Effect.annotateLogs({ plugin: taken.plugin }));
    }),

    /** All addresses of the plugins that run. */
    list: Effect.suspend(() =>
      Effect.forEach([...byName.values()], ({ plugin, hook }) =>
        Effect.map(hook.list, (all) => all.map((one) => Object.assign({ plugin }, one))),
      ),
    ).pipe(Effect.map((all) => all.flat())),
  };
});
export type Hooks = Effect.Success<ReturnType<typeof makeHooks>>;
