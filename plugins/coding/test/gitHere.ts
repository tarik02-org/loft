import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import { BOAT } from "@loft/plugin/testing/environmentHere";
import { gitIn, makeRepository, serveGit } from "@loft/utils/testing/gitServer";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { ClonesLive } from "../src/server/ClonesLive.ts";
import { LinkStoreTest } from "../src/server/LinkStoreTest.ts";
import { TOKEN, KeychainHere, makeHomeHere } from "./clonesHere.ts";
import { makeCoding } from "./codingHost.ts";

/** A host with `acme/app`, which takes pushes from who has the token of the account. */
export const makeHostHere = Effect.fnUntraced(function* () {
  const app = yield* makeRepository();
  yield* app.git("config", "http.receivepack", "true");
  yield* app.git("config", "receive.denyCurrentBranch", "ignore");
  const server = yield* serveGit(app, { password: TOKEN, path: "acme/app" });
  return { app, ...server, address: new URL(server.url).origin };
});

const answerOf = ({ text, isError }: { readonly text: string; readonly isError: boolean }) =>
  isError ? { error: text } : JSON.parse(text);

/**
 * A thread whose agent has an account on a host with `acme/app`, and an environment with a home folder and Git as it is.
 * The host in memory says how branches stand, and a real one has them.
 */
export const makeGitHere = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { environments, ...home } = yield* makeHomeHere();
  const spawner = Layer.succeed(
    ChildProcessSpawner.ChildProcessSpawner,
    yield* ChildProcessSpawner.ChildProcessSpawner,
  );
  const around = Layer.mergeAll(Layer.provide(environments, spawner), KeychainHere);
  const off = Layer.mock(TurnedOff, { has: () => Effect.succeed(false) });
  const coding = yield* makeCoding(LinkStoreTest, Layer.provideMerge(ClonesLive, around).pipe(Layer.provide(off)));
  const host = yield* makeHostHere();
  const thread = yield* coding.thread();
  yield* coding.account([thread.projectId], host.address);
  const checkout = `${home.folder}/app`;

  return {
    ...home,
    host,
    checkout,
    /** Git in the checkout, as an agent has it in its shell. */
    git: (...args: ReadonlyArray<string>) => gitIn(checkout, args),
    gitAt: (folder: string, ...args: ReadonlyArray<string>) => gitIn(folder, args),
    chmod: (path: string) => fs.chmod(`${home.folder}/../${path}`, 0o755),
    /** Commits there, each with a file of its own. */
    commit: Effect.fnUntraced(function* (...titles: ReadonlyArray<string>) {
      for (const title of titles) {
        yield* fs.writeFileString(`${checkout}/${title.replaceAll(" ", "-")}`, title);
        yield* gitIn(checkout, ["add", "--all"]);
        yield* gitIn(checkout, ["commit", "--quiet", "--message", title]);
      }
    }),
    /** What the thread works in, by the address that the checkout has. */
    works: (remote = host.url, ...paths: ReadonlyArray<string>) =>
      coding.checkOut(
        thread.projectId,
        (paths.length === 0 ? [checkout] : paths).map((path) => ({
          environmentId: BOAT.id,
          path,
          remote,
          branch: null,
        })),
      ),
    /** Has commands begin in this checkout. */
    beginsIn: (path: string) => coding.beginIn(BOAT.id, path),
    use: (name: string, input: object = {}) => Effect.map(coding.use(thread, `repos__${name}`, input), answerOf),
    intended: (input: object = {}) => coding.intended(thread, "repos__push", input),
    /** Pushes with a yes of the person, once this has happened. */
    agreed: <R = never>(
      input: object = {},
      meanwhile: Effect.Effect<unknown, never, R> | Effect.Effect<void> = Effect.void,
    ) =>
      Effect.map(coding.agreed(thread, "repos__push", input, meanwhile), ({ intents, used }) => ({
        intents,
        answer: answerOf(used),
      })),
  };
});
