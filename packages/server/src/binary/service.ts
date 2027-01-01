import { LocalServerAnswer } from "@loft/domain/LocalServer";
import type { LocalServerStep } from "@loft/domain/LocalServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";

import { makeLaunchd } from "../service/launchd.ts";
import { Brought } from "../service/Brought.ts";
import { layerOwnServer, OwnServer } from "../service/OwnServer.ts";
import { systemOf } from "../site/ownComputer.ts";
import { makePlace } from "../service/place.ts";
import type { Place } from "../service/place.ts";
import { readConfig } from "../service/ServiceConfig.ts";
import { ServiceManager } from "../service/ServiceManager.ts";
import { ServiceProblem } from "../service/ServiceProblem.ts";
import { makeSystemd } from "../service/systemd.ts";
import { makeTaskScheduler } from "../service/taskScheduler.ts";
import { wordsOf } from "../service/words.ts";
import { unpackBundle } from "../site/unpackBundle.ts";
import type { About } from "./About.ts";
import * as NodeBinary from "./NodeBinary.ts";

const encodeAnswer = Schema.encodeEffect(Schema.fromJsonString(LocalServerAnswer));

const STEPS: Readonly<Record<LocalServerStep, string>> = {
  copying: "Copying Loft",
  starting: "Starting Loft",
  updating: "Updating Loft",
};

const jsonFlag = Flag.Boolean("json").pipe(
  Flag.withDescription("Print lines of JSON, for programs"),
  Flag.withDefault(false),
);

const place = Effect.suspend(() => makePlace(systemOf(NodeBinary.platform)));

const say = (isJson: boolean, answer: LocalServerAnswer, words: string) =>
  Effect.flatMap(isJson ? Effect.orDie(encodeAnswer(answer)) : Effect.succeed(words), Console.log);

const showing = (isJson: boolean) =>
  Effect.flatMap(
    Effect.flatMap(OwnServer, ({ state }) => state),
    (state) => say(isJson, state, wordsOf(state)),
  );

const managerOf = (at: Place) => {
  switch (at.system) {
    case "macos":
      return makeLaunchd(at, NodeBinary.user() ?? 0);
    case "windows":
      return makeTaskScheduler(at);
    case "linux":
      return makeSystemd(at);
  }
};

/**
 * `loft service`: Loft on the person's own computer, which the system starts when they sign in. `run` is what it starts,
 * and is given how to start the server.
 */
export const makeService = <StartError, StartNeeds>(
  about: typeof About.Type,
  start: (options: {
    readonly data: string;
    readonly env: Readonly<Record<string, string>>;
    readonly home: string;
  }) => Effect.Effect<void, StartError, StartNeeds>,
) => {
  const layer = Layer.unwrap(
    Effect.gen(function* () {
      if (NodeBinary.user() === 0) {
        return yield* new ServiceProblem({ words: "Loft can't be installed for root. Run this as your own user" });
      }
      const at = yield* place;
      const files = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
      return layerOwnServer(at).pipe(
        Layer.provide(Layer.effect(ServiceManager, managerOf(at))),
        Layer.provide(
          Layer.succeed(
            Brought,
            Brought.of({
              about: { version: about.version, built: about.built },
              program: NodeBinary.program,
              unpack: (to) =>
                unpackBundle(Stream.succeed(NodeBinary.bytesOf("bundle.zip")), to).pipe(
                  Effect.provideContext(files),
                  Effect.catchTag(
                    ["ZipError", "PlatformError"],
                    ({ message }) => new ServiceProblem({ words: `Couldn't unpack Loft: ${message}` }),
                  ),
                ),
            }),
          ),
        ),
      );
    }),
  ).pipe(Layer.provide(NodeCrypto.layer));

  /** Whatever goes wrong is an answer too, for a program. */
  const answering = <E extends { readonly message: string }, R>(
    isJson: boolean,
    doing: Effect.Effect<void, E, R | OwnServer>,
  ) =>
    doing.pipe(
      Effect.provide(layer),
      // BOUNDARY: Every CLI failure must be printed in the requested format before exiting with status 1.
      Effect.catch((error: { readonly message: string; readonly command?: string }) =>
        Effect.andThen(
          say(
            isJson,
            { type: "problem", words: error.message },
            error.command === undefined ? error.message : `${error.message}. Or run: ${error.command}`,
          ),
          Effect.sync(() => {
            NodeBinary.endWith(1);
          }),
        ),
      ),
    );

  const install = Command.make(
    "install",
    {
      port: Flag.Int("port").pipe(
        Flag.withDescription("The port on this computer. Default: 4400, or the next one that is free"),
        Flag.optional,
      ),
      json: jsonFlag,
    },
    ({ port, json }) =>
      answering(
        json,
        Effect.gen(function* () {
          const state = yield* (yield* OwnServer).install(Option.getOrUndefined(port), (step) =>
            say(json, { type: "step", step }, STEPS[step]),
          );
          yield* say(json, state, wordsOf(state));
        }),
      ),
  ).pipe(Command.withDescription("Install Loft for you on this computer and start it, or update it. Your data stays"));

  const remove = Command.make(
    "remove",
    {
      data: Flag.Boolean("delete-data").pipe(
        Flag.withDescription("Delete your threads, settings and credentials, too"),
        Flag.withDefault(false),
      ),
      json: jsonFlag,
    },
    ({ data, json }) =>
      answering(
        json,
        Effect.gen(function* () {
          const own = yield* OwnServer;
          const { data: folder } = yield* own.state;
          yield* own.remove(data);
          yield* say(
            json,
            { type: "done" },
            data ? "Loft and its data are removed" : `Loft is removed. Your data is still in ${folder}`,
          );
        }),
      ),
  ).pipe(Command.withDescription("Stop Loft and remove it from this computer. Your data stays"));

  const startAgain = Command.make("start", { json: jsonFlag }, ({ json }) =>
    answering(
      json,
      Effect.andThen(
        Effect.flatMap(OwnServer, (own) => own.start),
        showing(json),
      ),
    ),
  ).pipe(Command.withDescription("Start Loft again after stop"));

  const stop = Command.make("stop", { json: jsonFlag }, ({ json }) =>
    answering(
      json,
      Effect.andThen(
        Effect.flatMap(OwnServer, (own) => own.stop),
        showing(json),
      ),
    ),
  ).pipe(Command.withDescription("Stop Loft until you start it again"));

  const status = Command.make("status", { json: jsonFlag }, ({ json }) => answering(json, showing(json))).pipe(
    Command.withDescription("Show whether Loft is running, and where its data and its log are"),
  );

  const signIn = Command.make("sign-in", {}, () =>
    answering(
      true,
      Effect.gen(function* () {
        const own = yield* OwnServer;
        yield* say(true, { type: "signIn", ...(yield* own.signIn) }, "");
      }),
    ),
  ).pipe(Command.withDescription("Print what signs in an app on this computer, once"), Command.unlisted);

  const run = Command.make("run", {}, () =>
    Effect.gen(function* () {
      const at = yield* place;
      const config = yield* readConfig(at);
      if (config === undefined) {
        return yield* new ServiceProblem({ words: "Loft isn't installed on this computer" });
      }
      return yield* start({
        data: at.data,
        home: at.home,
        env: {
          LOFT_SERVICE_DIR: at.root,
          LOFT_DATA_DIR: at.data,
          LOFT_HOST: "127.0.0.1",
          LOFT_PORT: String(config.port),
          ...(config.path === "" ? {} : { PATH: config.path }),
        },
      });
    }).pipe(Effect.provide(NodeCrypto.layer)),
  ).pipe(Command.withDescription("What the system starts"), Command.unlisted);

  return Command.make("service").pipe(
    Command.withDescription("Loft on your own computer, started when you sign in"),
    Command.withSubcommands([install, remove, startAgain, stop, status, signIn, run]),
  );
};
