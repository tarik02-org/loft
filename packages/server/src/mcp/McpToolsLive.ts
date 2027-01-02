import { ENV, refOf } from "@loft/domain/Equipment";
import { environmentOf, isOwnName, placeOf } from "@loft/domain/McpServer";
import type { McpServer } from "@loft/domain/McpServer";
import type { McpConnection } from "@loft/mcp/McpConnection";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { Catalog } from "../catalog/Catalog.ts";
import { Instances } from "../equipment/Instances.ts";
import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { instanceOf } from "./instance.ts";
import { moreAccess, nameTaken, ownName, problemOf, TURNED_OFF } from "./problem.ts";
import { McpRegistry, McpSeen } from "./McpRegistry.ts";
import { McpServers } from "./McpServers.ts";
import { McpTools } from "./McpTools.ts";
import type { McpKnown } from "./McpTools.ts";
import { seenOf } from "./seen.ts";

const encodeSeenJson = Schema.encodeSync(Schema.fromJsonString(McpSeen));

/** How long a server that was too slow is waited for from then on, until it is quick again. */
const SHORT_PATIENCE = Duration.millis(500);

/** What is known of one server. */
interface Known {
  /** What it offered when it was last well, also as text to compare it by. It stays when a look fails. */
  readonly offered?: { readonly text: string; readonly seen: McpSeen };
  /** Why the last look failed, if it did. */
  readonly problem?: McpKnown["problem"];
  /** Whether somebody has waited for it in vain since it last answered in time. */
  readonly isSlow?: boolean;
}

/** By name and place, as another server may get the same name. */
const keyOf = ({ name, at }: McpServer) => `${name} ${placeOf(at)}`;

export const makeMcpTools = Effect.fn("makeMcpTools")(function* () {
  const registry = yield* McpRegistry;
  const servers = yield* McpServers;
  const catalog = yield* Catalog;
  const toolSets = (yield* PluginRegistry).toolSets;

  const all = new Map<string, Known>();
  const learn = (server: McpServer, more: Known) => {
    all.set(keyOf(server), { ...all.get(keyOf(server)), ...more });
  };

  const seen = Effect.fnUntraced(function* (server: McpServer) {
    const offered = all.get(keyOf(server))?.offered;
    if (offered !== undefined) {
      return offered.seen;
    }
    const stored = yield* registry.seen(server.name);
    if (stored !== null) {
      learn(server, { offered: { text: encodeSeenJson(stored), seen: stored } });
    }
    return stored;
  });

  const hear = Effect.fnUntraced(function* (server: McpServer, connection: McpConnection) {
    const now = yield* seenOf(connection);
    const text = encodeSeenJson(now);
    const before = yield* seen(server);
    if (before === null || all.get(keyOf(server))?.offered?.text !== text) {
      learn(server, { offered: { text, seen: now } });
      yield* registry.see(server, now);
    }
  });

  const look = Effect.fn("McpTools.look")(
    function* (server: McpServer) {
      yield* hear(server, yield* servers.connect(server.name));
      const needed = yield* registry.needed(server);
      if (needed !== null && needed.reason !== "Scope") {
        yield* registry.need(server, null);
      }
      // It works, but something an agent wanted waits for a sign-in that reaches further.
      return needed?.reason === "Scope" ? moreAccess(needed.scope) : null;
    },
    Effect.scoped,
    (effect, server) =>
      effect.pipe(
        // The connection that all share may have been over without anybody noticing; the next one is new.
        Effect.retry({
          times: 1,
          while: (error) =>
            error._tag === "McpUnreachable" &&
            (error.reason._tag === "Closed" || error.reason._tag === "Ended" || error.reason._tag === "Network"),
        }),
        Effect.catchTag(
          [
            "NotFound",
            "McpUnreachable",
            "McpSignInNeeded",
            "McpProtocolBroken",
            "McpRefused",
            "McpUnsupported",
            "McpStoreFailed",
          ],
          Effect.fnUntraced(function* (error) {
            // A call wakes where it is, so nothing is wrong with one whose tools are known.
            const isAsleep = error._tag === "McpUnreachable" && error.reason._tag === "Asleep";
            return isAsleep && (yield* seen(server)) !== null ? null : problemOf(server, error);
          }),
        ),
        Effect.tap((problem) =>
          Effect.sync(() => {
            learn(server, { problem });
          }),
        ),
      ),
  );

  // Not of whoever asks first: a look goes on when nobody waits for it any more.
  const looks = yield* FiberMap.make<string, McpKnown["problem"], never>();
  // `FiberMap.run` ends either the look there is or the new one, and those who wait for it with it.
  const joining = yield* Semaphore.make(1);
  const lookingAt = Effect.fnUntraced(
    function* (server: McpServer) {
      const looking = yield* FiberMap.get(looks, keyOf(server));
      return Option.isSome(looking) ? looking.value : yield* FiberMap.run(looks, keyOf(server), look(server));
    },
    (effect) => Semaphore.withPermits(joining, 1)(effect),
  );

  /** Nothing of a server whose name a plugin has come to use, or that has Loft's, and why. */
  const outOfUse = ({ name }: McpServer) =>
    Effect.map(toolSets.ownerOf(name), (plugin): McpKnown | undefined =>
      isOwnName(name)
        ? { seen: null, problem: ownName(name) }
        : plugin === undefined
          ? undefined
          : { seen: null, problem: nameTaken(name, plugin) },
    );

  const known = Effect.fnUntraced(function* (server: McpServer) {
    const unusable = yield* outOfUse(server);
    if (unusable !== undefined) {
      return unusable;
    }
    return { seen: yield* seen(server), problem: all.get(keyOf(server))?.problem ?? null };
  });
  yield* (yield* Instances).register({
    list: Effect.flatMap(Effect.all([servers.list, catalog.environments]), ([list, environments]) =>
      Effect.forEach(
        list,
        Effect.fnUntraced(function* (server) {
          const one = yield* known(server);
          if (one.seen === null && one.problem === null && !(yield* servers.isOff(server.name))) {
            // Nobody has asked it yet, and agents are to be told what it is for. The next time this is known.
            yield* lookingAt(server);
          }
          const where = environmentOf(server.at);
          const environment = environments.find(({ id }) => id === where);
          return {
            ...instanceOf(server, one),
            ...(environment === undefined ? {} : { needs: refOf(ENV, environment.name) }),
          };
        }),
      ),
    ),
  });

  const ask: McpTools["Service"]["ask"] = Effect.fn("McpTools.ask")(function* (server, patience) {
    const unusable = yield* outOfUse(server);
    if (unusable !== undefined) {
      return unusable;
    }
    if (yield* servers.isOff(server.name)) {
      return { seen: yield* seen(server), problem: TURNED_OFF };
    }
    const looking = yield* lookingAt(server);
    const most = Duration.fromInputUnsafe(patience);
    const answer = yield* Fiber.join(looking).pipe(
      Effect.timeoutOption(all.get(keyOf(server))?.isSlow === true ? Duration.min(most, SHORT_PATIENCE) : most),
    );
    if (Option.isNone(answer)) {
      learn(server, { isSlow: true });
      return {
        seen: yield* seen(server),
        problem: all.get(keyOf(server))?.problem ?? {
          kind: "Unreachable" as const,
          text: "It has not answered yet.",
        },
        isComing: true,
      };
    }
    learn(server, { isSlow: false });
    return { seen: yield* seen(server), problem: answer.value };
  });

  const hearInTools = Effect.fn("McpTools.hear")(function* (server: McpServer, connection: McpConnection) {
    yield* hear(server, connection);
    learn(server, { problem: null });
  });

  const answered = Effect.fn("McpTools.answered")(function* (server: McpServer) {
    const looking = yield* FiberMap.get(looks, keyOf(server));
    yield* Option.isSome(looking) ? Fiber.join(looking.value) : Effect.void;
  });

  return McpTools.of({ known, ask, hear: hearInTools, answered });
});

export const McpToolsLive = Layer.effect(McpTools, makeMcpTools());
