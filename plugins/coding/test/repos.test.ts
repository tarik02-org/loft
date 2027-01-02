import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { afterEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import {
  FORGE_ADDRESS,
  FORGE_TOKEN,
  RELEASES,
  aRun,
  artifacts,
  cancelled,
  releases,
  repositories,
  resetForge,
  runs,
  started,
  tokens,
  whileStarting,
} from "../src/testing/fakeForge.ts";
import { makeCoding } from "./codingHost.ts";

afterEach(resetForge);

it.effect("makes a repository of the account or of an organization, and says where Git finds it", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working();
    const own = yield* coding.use(thread, "repos__create", { repository: "tides" });
    const theirs = yield* coding.use(thread, "repos__create", { repository: "acme/sea/tides", isPublic: true });
    const none = yield* coding.use(thread, "repos__create", { repository: "acme/.." });
    expect(JSON.parse(own.text)).toEqual({
      repository: "loft/tides",
      url: `${FORGE_ADDRESS}/loft/tides`,
      clone: `${FORGE_ADDRESS}/loft/tides.git`,
      isPublic: false,
    });
    expect(JSON.parse(theirs.text)).toMatchObject({ repository: "acme/sea/tides", isPublic: true });
    expect(none).toMatchObject({ isError: true });
    expect([...repositories.keys()]).toEqual(["loft/tides", "acme/sea/tides"]);
  }),
);

it.effect("asks before what everybody would see, with whose it is, its name and that it is public", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    const hidden = yield* coding.intended(thread, "repos__create", {
      repository: "tides",
      description: "High and low",
    });
    const seen = yield* coding.intended(thread, "repos__create", { repository: "acme/tides", isPublic: true });
    const draft = yield* coding.intended(thread, "repos__create_release", { tag: "v1", notes: "New", isDraft: true });
    const release = yield* coding.intended(thread, "repos__create_release", { tag: "v1", notes: "New" });
    expect(hidden).toEqual([
      { category: "write", target: "loft/tides", detail: "Private, on forge.example\n\nHigh and low" },
    ]);
    expect(seen).toMatchObject([
      { category: "dangerous", target: "acme/tides", doubt: expect.stringContaining("public") },
    ]);
    expect(draft).toMatchObject([{ category: "write", target: "acme/app" }]);
    expect(release).toMatchObject([
      { category: "dangerous", target: "acme/app", detail: expect.stringMatching(/v1.*main branch[^]*New/) },
    ]);
  }),
);

it.effect("forks a repository to the account, or to where it is told", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    const own = yield* coding.use(thread, "repos__fork");
    const theirs = yield* coding.use(thread, "repos__fork", { repository: "sea/waves", to: "acme/foam" });
    expect(JSON.parse(own.text)).toMatchObject({ repository: "loft/app" });
    expect(JSON.parse(theirs.text)).toMatchObject({ repository: "acme/foam" });
  }),
);

it.effect("makes a release and finds it again, and refuses a kind that the host has not before anybody is asked", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    yield* coding.use(thread, "repos__create_release", { tag: "v1", notes: "The first" });
    yield* coding.use(thread, "repos__create_release", { tag: "v2", title: "Tides", notes: "Later", isDraft: true });
    const all = yield* coding.use(thread, "repos__list_releases");
    const first = yield* coding.use(thread, "repos__read_release", { tag: "v1" });
    const refusal = yield* Effect.flip(
      coding.intended(thread, "repos__create_release", { tag: "v3", notes: "", isPrerelease: true }),
    );
    expect(JSON.parse(all.text)).toMatchObject([
      { tag: "v2", title: "Tides", isDraft: true, published: null },
      { tag: "v1", published: "1970-01-01T00:00:00.000Z" },
    ]);
    expect(JSON.parse(first.text)).toMatchObject({ tag: "v1", notes: "The first" });
    expect(refusal.message).toContain("prerelease");
    expect(releases).toHaveLength(2);
  }),
);

it.effect("runs a workflow, and says what came of it once it is over, though the host did not answer meanwhile", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    const asked = yield* coding.intended(thread, "repos__run_workflow", {
      workflow: "release.yml",
      inputs: { dry: true },
    });
    const isForOthers = yield* Effect.forEach(["repos__run_workflow", "repos__push", "repos__create"], (name) =>
      coding.isForOthers(thread, name),
    );
    expect(isForOthers).toEqual([true, false, false]);
    const ran = yield* coding.use(thread, "repos__run_workflow", { workflow: "release.yml", inputs: { dry: true } });
    const now = yield* coding.use(thread, "repos__read_run", { run: 1 });
    tokens.set(FORGE_TOKEN, "unknown");
    const waiting = yield* Effect.forkChild(coding.use(thread, "repos__read_run", { run: 1, untilOver: true }));
    const early = yield* Effect.sync(() => waiting.pollUnsafe()).pipe(passing("5 minutes"));
    tokens.set(FORGE_TOKEN, "write");
    const job = { description: null, url: null, took: 5, hasLog: true };
    runs.set(1, aRun(1, { state: "failure", jobs: [{ ...job, id: "7", name: "publish", state: "failure" }] }));
    yield* Effect.sync(() => waiting.pollUnsafe()).pipe(
      passing("1 minute"),
      waitUntil("the end of the run", (exit) => exit !== undefined),
    );
    const { text } = yield* Fiber.join(waiting);
    expect(asked).toEqual([
      {
        target: "acme/app:release.yml",
        does: "run release.yml of acme/app",
        about: "On the main branch",
        detail: "dry: true",
      },
    ]);
    expect(started).toEqual([{ workflow: "release.yml", ref: undefined, inputs: { dry: true }, variables: {} }]);
    expect(JSON.parse(ran.text)).toEqual({
      run: 1,
      url: `${FORGE_ADDRESS}/acme/app/runs/1`,
      ref: "main",
      commit: "c0ffee1",
    });
    expect(JSON.parse(now.text)).toMatchObject({ state: "pending", jobs: [] });
    expect(early).toBeUndefined();
    expect(JSON.parse(text)).toMatchObject({
      state: "failure",
      jobs: [{ name: "publish", state: "failure", job: "7" }],
    });
  }),
);

it.effect("asks about a workflow by its host's own names, however the agent spells it", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    const targets = yield* Effect.forEach([RELEASES.file, RELEASES.number], (workflow) =>
      coding.intended(thread, "repos__run_workflow", { repository: "Acme/App", workflow }),
    );
    expect(targets.flat().map(({ target }) => target)).toEqual(["acme/app:release.yml", "acme/app:release.yml"]);
  }),
);

it.effect("tells that there is no such run, once a new one would be known to its host", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    const waiting = yield* Effect.forkChild(coding.use(thread, "repos__read_run", { run: 5, untilOver: true }));
    yield* Effect.sync(() => waiting.pollUnsafe()).pipe(
      passing("5 seconds"),
      waitUntil("an answer", (exit) => exit !== undefined),
    );
    expect(yield* Fiber.join(waiting)).toMatchObject({ isError: true });
  }),
);

it.effect("finds a run that its host doesn't know yet as it is started, and says what it is of", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    whileStarting.hides = 2;
    const starting = yield* Effect.forkChild(
      coding.use(thread, "repos__run_workflow", { workflow: "release.yml", ref: "next" }),
    );
    yield* Effect.sync(() => starting.pollUnsafe()).pipe(
      passing("5 seconds"),
      waitUntil("the run to be known", (exit) => exit !== undefined),
    );
    const ran = yield* Fiber.join(starting);
    expect(JSON.parse(ran.text)).toMatchObject({ run: 1, ref: "next", commit: "c0ffee1" });

    // Another server of the host may still not know it.
    whileStarting.hides = 2;
    const reading = yield* Effect.forkChild(coding.use(thread, "repos__read_run", { run: 1 }));
    yield* Effect.sync(() => reading.pollUnsafe()).pipe(
      passing("5 seconds"),
      waitUntil("the pending run", (exit) => exit !== undefined),
    );
    const now = yield* Fiber.join(reading);
    expect(now.isError).toBe(false);
    expect(JSON.parse(now.text)).toMatchObject({ run: 1, state: "pending" });

    whileStarting.hides = 2;
    runs.set(1, aRun(1, { state: "success" }));
    const waiting = yield* Effect.forkChild(coding.use(thread, "repos__read_run", { run: 1, untilOver: true }));
    yield* Effect.sync(() => waiting.pollUnsafe()).pipe(
      passing("5 seconds"),
      waitUntil("the end of the run", (exit) => exit !== undefined),
    );
    expect(yield* Fiber.join(waiting)).toMatchObject({ isError: false });
    expect(started).toHaveLength(1);
  }),
);

it.effect("says what stands in for a login on hosts where the thread has an account that is let in", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread, account } = yield* coding.working();
    const known = yield* coding.insteadOfLogin(thread);
    const without = yield* coding.insteadOfLogin(yield* coding.thread());
    Object.assign(account, { problem: "Its token is not good any more" });
    const refused = yield* coding.insteadOfLogin(thread);
    expect(known).toEqual([
      {
        address: FORGE_ADDRESS,
        use: expect.stringMatching(
          /signed in as loft on forge\.example.*repos__pull.*all branches.*repos__clone.*repos__push/,
        ),
      },
    ]);
    expect([without, refused]).toEqual([[], []]);
  }),
);

it.effect(
  "cancels what the conversation started without a further yes, and asks for any other as for starting it",
  () =>
    Effect.gen(function* () {
      const coding = yield* makeCoding();
      const { thread } = yield* coding.working("tides");
      runs.set(7, aRun(7));
      yield* coding.use(thread, "repos__run_workflow", { workflow: "release.yml" });
      const own = yield* coding.intended(thread, "repos__cancel_run", { repository: "Acme/App", run: 1 });
      const other = yield* coding.intended(thread, "repos__cancel_run", { run: 7 });
      const elsewhere = yield* coding.intended(thread, "repos__cancel_run", { repository: "sea/waves", run: 1 });
      const [starting] = yield* coding.intended(thread, "repos__run_workflow", { workflow: "release.yml" });
      expect(own).toMatchObject([{ target: "acme/app:release.yml", isAnswer: true }]);
      expect(other).toMatchObject([{ target: starting?.target, does: "cancel a run of release.yml of acme/app" }]);
      for (const [intent] of [other, elsewhere]) {
        expect(intent).not.toHaveProperty("isAnswer");
      }

      yield* coding.use(thread, "repos__cancel_run", { run: 1 });
      expect(cancelled).toEqual([1]);
    }),
);

it.effect("finds the runs of a commit or a branch", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    runs.set(7, aRun(7, { commit: "abc", state: "failure" }));
    runs.set(8, aRun(8, { ref: "next" }));
    const ofCommit = yield* coding.use(thread, "repos__list_runs", { commit: "abc" });
    const ofBranch = yield* coding.use(thread, "repos__list_runs", { branch: "next" });
    expect(JSON.parse(ofCommit.text)).toMatchObject([{ run: 7, workflow: "release.yml", state: "failure" }]);
    expect(JSON.parse(ofBranch.text)).toMatchObject([{ run: 8 }]);
  }),
);

it.effect("puts an artifact into a file as it is, and none that is too large", () =>
  Effect.gen(function* () {
    const coding = yield* makeCoding();
    const { thread } = yield* coding.working("tides");
    runs.set(7, aRun(7, { artifacts: [{ id: "9", name: "../app", size: 3 }] }));
    artifacts.set("9", () => new Response("zip"));
    artifacts.set("10", () => new Response("zip", { headers: { "content-length": "200000000" } }));
    const piece = new Uint8Array(1024 * 1024);
    artifacts.set(
      "11",
      () =>
        new Response(
          new ReadableStream({
            pull: (controller) => {
              controller.enqueue(piece);
            },
          }),
        ),
    );
    const read = yield* coding.use(thread, "repos__read_run", { run: 7 });
    const [got, said, endless] = yield* Effect.forEach(["9", "10", "11"], (artifact) =>
      coding.use(thread, "repos__download_artifact", { artifact, to: "/work/out/" }),
    );
    expect(JSON.parse(read.text)).toMatchObject({ artifacts: [{ artifact: "9", name: "../app", size: 3 }] });
    expect(got?.text).toContain("/work/out/9.zip");
    for (const refused of [said, endless]) {
      expect(refused).toMatchObject({ isError: true, text: expect.stringContaining("larger than") });
    }
    expect([...coding.files].map(([path, bytes]) => [path, new TextDecoder().decode(bytes)])).toEqual([
      ["/work/out/9.zip", "zip"],
    ]);
  }),
);
