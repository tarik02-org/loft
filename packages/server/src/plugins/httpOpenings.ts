import type { PluginId } from "@loft/domain/Plugin";
import type { Underway } from "@loft/plugin/host/underway";
import { Hooks } from "@loft/plugin/server/Hooks";
import { Hosts } from "@loft/plugin/server/Hosts";
import type { HostsBelow } from "@loft/plugin/server/Hosts";
import { Programs } from "@loft/plugin/server/Programs";
import type { CallingProgram } from "@loft/plugin/server/Programs";
import { Requests } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import { Rpcs } from "@loft/plugin/server/Rpcs";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { isProgram, ProgramFiles } from "../environments/ProgramFiles.ts";
import { servePluginRpcs } from "../rpc/serveRpcs.ts";
import type { ServedPlugin } from "../rpc/serveRpcs.ts";
import { OwnTls } from "../secrets/OwnTls.ts";
import { Site } from "../site/Site.ts";
import { isNewer } from "../site/isNewer.ts";
import type { Hooks as HooksHere } from "./hooks.ts";
import { putWhileOpen } from "../registry/ScopedRegistry.ts";

export const makeHttpOpenings = Effect.fnUntraced(function* (underway: Underway, hooks: HooksHere) {
  const { home, publicHome, besides } = yield* Site;
  const { offered } = yield* OwnTls;
  const files = yield* ProgramFiles;

  const answering = new Map<PluginId, ServedPlugin>();
  /** By what they call as. */
  const programs = new Map<string, CallingProgram>();
  /** By their domains. */
  const hosts = new Map<string, HostsBelow>();
  const requested = new Map<PluginId, AnsweredRequests>();

  /** Until the scope closes: who waits for it hears then that nobody answers any more. */
  const whileOpen = Effect.fnUntraced(function* <R>(
    answer: Effect.Effect<HttpServerResponse.HttpServerResponse, never, R>,
  ) {
    const over = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
    const gone = Effect.as(Deferred.await(over), HttpServerResponse.empty({ status: 503 }));
    return { answer: Effect.raceFirst(answer, gone) };
  });

  const openings = Context.make(Hooks, {
    add: (hook, { id }) => hooks.take(id, hook, underway.of(id).counted),
    addressOf: (hook, key) => {
      const path = UrlPath.make`/api/hooks/${hook}/${key}`;
      return { path, url: publicHome === null ? null : `${publicHome}${path}` };
    },
  }).pipe(
    Context.add(Hosts, {
      home,
      originOf: besides,
      add: Effect.fnUntraced(function* (below: HostsBelow) {
        yield* putWhileOpen(hosts, below.domain, { ...below, ...(yield* whileOpen(below.answer)) });
      }),
    }),
    Context.add(Programs, {
      add: (program) => putWhileOpen(programs, program.name, program),
      script: Effect.fnUntraced(function* (name, word, reader = "shell") {
        const isThere = isProgram(name) && (yield* files.hashes(name)) !== undefined;
        const path =
          reader === "powershell" ? UrlPath.make`/link/windows/${name}/${word}` : UrlPath.make`/link/${name}/${word}`;
        return isThere ? { path, pin: (yield* offered) ?? null } : null;
      }),
      newer: Effect.fnUntraced(function* (name, than) {
        const version = isProgram(name) ? yield* files.version(name) : undefined;
        return version !== undefined && isNewer(version, than) ? version : undefined;
      }),
      signed: (name, computer) => (isProgram(name) ? files.signed(name, computer) : Effect.undefined),
      ready: (name, computer) => (isProgram(name) ? files.ready(name, computer) : Effect.void),
    }),
    Context.add(Requests, {
      add: (answer, { id }) => Effect.flatMap(whileOpen(answer), (open) => putWhileOpen(requested, id, open.answer)),
    }),
    Context.add(Rpcs, {
      answer: (group, { id }) => {
        const { counted } = underway.of(id);
        return Effect.flatMap(
          servePluginRpcs(group, { plugin: id, counted: (answer) => counted("a request of the app", answer) }),
          (served) => putWhileOpen(answering, id, served),
        );
      },
    }),
  );

  return { openings, answering, programs, hosts, requested };
});
