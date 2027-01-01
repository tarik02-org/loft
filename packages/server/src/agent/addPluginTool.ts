import type { PluginInfo } from "@loft/domain/Plugin";
import type { ThreadId } from "@loft/domain/Thread";
import * as Tool from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Access } from "../access/Access.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { DeveloperMode } from "../updates/DeveloperMode.ts";
import { asOwn, turnedOff } from "./developing.ts";
import { makeBeginOnce } from "./sending.ts";
import { Places } from "./Places.ts";

/** Of the file of a plugin, in bytes. */
const LARGEST = 50_000_000;

/** What came of it, for the agent. */
const outcome = (info: PluginInfo | undefined, version: string) => {
  const { name = "The plugin", state, failed, version: now } = info ?? {};
  if (failed?.version === version) {
    return Tool.failed(
      `${name} ${version} did not start, so ${now === undefined ? "the one that came with Loft" : now} runs again: ${failed.detail}`,
    );
  }
  switch (state?._tag) {
    case "Running":
      return Effect.succeed(`${name} ${version} runs. Pages that are open have its part in the app too.`);
    case "Off":
      return Effect.succeed(
        `${name} ${version} is there, and turned off: the person can turn it on in Settings, Plugins.`,
      );
    case "Waiting":
      return Effect.succeed(`${name} ${version} is there, and waits for the plugin ${state.on}, which does not run.`);
    case "Broken":
      return Tool.failed(`${name} ${version} did not start: ${state.detail}`);
    case undefined:
      return Tool.failed("The plugin is gone again: somebody has removed it.");
  }
};

/** Lets an agent put a plugin that it has made into Loft, once the person agrees. */
export const makeAddPlugin = Effect.fn("makeAddPlugin")(function* (threadId: ThreadId) {
  const access = yield* Access;
  const beginOnce = yield* makeBeginOnce(threadId);
  const plugins = yield* Plugins;
  const { isOn, untilOff } = yield* DeveloperMode;
  const { named } = yield* Places;
  const infos = Effect.map(
    Stream.runHead(plugins.infos),
    Option.getOrElse((): ReadonlyArray<PluginInfo> => []),
  );

  return Tool.own({
    name: "add_plugin",
    description:
      "Have a plugin that you have made run in this Loft, or take the place of its version before, once the person agrees. Make its file with `node packages/plugin-build/src/main.ts build <folder>` in a checkout of Loft. If it does not start, the one before comes back, and you are told why.",
    input: Schema.Struct({
      at: Schema.optionalKey(Schema.String),
      path: Schema.NonEmptyString.annotate({ description: "Of the file, which ends with `.loft`" }),
      what: Schema.NonEmptyString.annotate({
        description: "What it does, or what is new in it, in a sentence: the person decides by it",
      }),
    }),
    resumable: true,
    leavable: true,
    run: Effect.fnUntraced(function* ({ at, path, what }, { callId }) {
      if (!(yield* isOn)) {
        return yield* turnedOff;
      }
      const place = yield* named(threadId, at);
      yield* place.canBeUsed;
      const file = yield* Effect.scoped(
        Effect.flatMap(place.openFile(path, LARGEST), (opened) => Stream.mkUint8Array(ByteSource.content(opened))),
      );
      const { hash, manifest, signer } = yield* Effect.catchTag(plugins.open(file), "Rejected", Tool.toFailure);
      const { id, name, version } = manifest;
      const isIt = (one: PluginInfo) => one.id === id;
      const there = (yield* infos).find(isIt);
      yield* Effect.raceFirst(
        access.check(
          { threadId, callId },
          {
            ...asOwn("add_plugin", what),
            installs: {
              _tag: "Plugin",
              name,
              version,
              before: there === undefined || there.comesAlong === true ? null : (there.version ?? there.name),
              signer,
            },
          },
        ),
        Effect.andThen(untilOff, turnedOff),
      );
      yield* beginOnce(callId);
      yield* Effect.catchTag(
        plugins.take(hash, { isPerson: true, isUntrusted: true }),
        ["NotFound", "Rejected", "SessionNeeded"],
        Tool.toFailure,
      );
      return yield* outcome((yield* infos).find(isIt), version);
    }),
  });
});
