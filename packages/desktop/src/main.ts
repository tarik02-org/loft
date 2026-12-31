import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";

import { ElectronApp } from "./electron/ElectronApp.ts";
import { ElectronAppLive } from "./electron/ElectronAppLive.ts";
import { ShellLive } from "./runtime.ts";
import { shell } from "./shell.ts";

const isPrepared = Latch.makeUnsafe();

const main = Effect.gen(function* () {
  const app = yield* ElectronApp;
  yield* app.keepDumps;
  // Two of them would write over each other's file, so another one does not even read it.
  if (yield* app.isOnlyOne) {
    yield* shell(isPrepared.open).pipe(Effect.scoped, Effect.provide(ShellLive));
  }
  // What was to be written is written by now.
  yield* app.quit;
});

NodeRuntime.runMain(main.pipe(Effect.provide([ElectronAppLive, NodeServices.layer]), Effect.ensuring(isPrepared.open)));

// Electron becomes ready only once this module has come to its end. What it has to hear before that, such as which
// servers count as encrypted, is in a file, and reading one takes a moment.
await Effect.runPromise(isPrepared.await);
