import { CallId } from "@loft/domain/CallId";
import { isSecretHandle } from "@loft/domain/SecretHandle";
import * as Tool from "@loft/engine/Tool";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { cameTo, makeScriptsHere } from "./support/kits/scriptsHere.ts";
import { START } from "./support/contracts/scriptJournal.ts";
import { databaseMissed, loseDatabase } from "./support/loft/losable.ts";

// Scripts of one thread with their journal. How one is run up to where it was is in `runScript.test.ts`, and what engines
// and environments make of it in `scripts.test.ts`.

const work = (what: string, tool = "work") => `await tools.${tool}(${JSON.stringify({ what })})`;
const pictured = (name: string) =>
  Tool.make({
    name,
    description: "Shows a picture",
    input: Schema.Struct({ nth: Schema.Int }),
    run: ({ nth }) =>
      Effect.succeed({ text: `${nth}`, images: [{ mimeType: "image/png", bytes: Uint8Array.of(nth) }] }),
  });

it.live("gives a script more than an agent would see, and says so where that is too long for it too", () =>
  Effect.gen(function* () {
    const long = Tool.make({
      name: "long",
      description: "Answers with much",
      input: Schema.Struct({ length: Schema.Int }),
      output: Schema.Struct({ said: Schema.String }),
      run: ({ length }) => Effect.succeed({ value: { said: "x".repeat(length) } }),
    });
    const { server } = yield* makeScriptsHere;
    const { run } = yield* server({ tools: [long] });
    const { text } = yield* cameTo(
      yield* run(`
        const { said } = await tools.long({ length: 500_000 });
        const error = await tools.long({ length: 1_000_000 }).catch(({ message }) => message);
        return said.length + " " + error;
      `),
    );
    expect(text).toMatch(/^500000 .*longer than a script can take/);
  }),
);

it.live("shows the agent the last pictures of tools that only a script can call", () =>
  Effect.gen(function* () {
    const { server } = yield* makeScriptsHere;
    const { run } = yield* server({
      tools: [pictured("read"), { name: "sea", description: "", isDeferred: true, tools: [pictured("sea__look")] }],
    });
    const shownBy = (nths: ReadonlyArray<number>, callId: string) =>
      Effect.map(
        Effect.flatten(
          Effect.flatMap(
            run(
              `await tools.read({ nth: 9 }); for (const nth of ${JSON.stringify(nths)}) { await tools.sea__look({ nth }); } return "end";`,
              callId,
            ),
            Fiber.join,
          ),
        ),
        (said) => {
          const { text, images = [] } = Tool.outputOf(said);
          return { text, images: images.map(({ bytes }) => bytes[0]) };
        },
      );
    expect(yield* shownBy([], "none")).toEqual({ text: "end", images: [] });
    expect(yield* shownBy([1, 2], "few")).toEqual({ text: "end", images: [1, 2] });
    expect(yield* shownBy([1, 2, 3, 4, 5, 6], "many")).toEqual({
      text: "end\nOnly the last 4 of 6 pictures are shown.",
      images: [3, 4, 5, 6],
    });
  }),
);

it.live("goes on with a script after a restart, by the same clock and the same chance, and does nothing twice", () =>
  Effect.gen(function* () {
    const { server, begun, letGo, begunBy, done } = yield* makeScriptsHere;
    const code = `
      const name = Math.random() + "-" + Date.now();
      const first = await Promise.race([tools.bash({ output: name }), tools.bash({ output: name + "b" })]);
      ${work("one")};
      await tools.bash({ output: new Date().getTime() + "x" + first.output });
      const cut = await tools.work_once({ what: "once" }).catch(({ message }) => message);
      return { two: ${work("two")}, isSame: first.output === name, cut, name };
    `;
    const first = yield* server();
    yield* first.run(code);
    yield* letGo("one");
    yield* begun("once");
    const before = first.callsOf().map(({ input }) => input);
    yield* first.end;

    const second = yield* server();
    const running = yield* second.run(code);
    yield* begun("two");
    const between = [...done];
    yield* second.end;
    const third = yield* server();
    yield* letGo("two");
    const again = yield* third.run(code);
    const { text } = yield* cameTo(again);
    yield* Fiber.await(running);
    expect(JSON.parse(text)).toMatchObject({ two: "two", isSame: true, cut: `work_once: ${Tool.CUT_OFF}` });
    expect(between).toEqual(["one done", "once stopped"]);
    expect(done).toEqual(["one done", "once stopped", "two stopped", "two done"]);
    // One that goes on is the same call, by which its command is found again.
    expect([...begunBy]).toEqual([
      ["one", ["call/c3"]],
      ["once", ["call/c5"]],
      ["two", ["call/c6", "call/c6"]],
    ]);
    expect(
      third
        .callsOf()
        .slice(0, before.length)
        .map(({ input }) => input),
    ).toEqual(before);
  }),
);

it.live("calls nothing any more once another server has the thread, and keeps nothing", () =>
  Effect.gen(function* () {
    const { server, begun, letGo, done, journal, threadId } = yield* makeScriptsHere;
    const { run, lose } = yield* server();
    const script = yield* run(`${work("first")}; ${work("second")};`);
    yield* begun("first");
    yield* lose;
    yield* Effect.all([letGo("second"), letGo("first")]);
    const { isError, text } = yield* cameTo(script);
    expect([isError, text]).toEqual([true, expect.stringContaining(Tool.TAKEN_OVER)]);
    expect(done).toEqual(["first done"]);
    expect(yield* journal.find({ threadId, callId: CallId.make("call") })).toMatchObject({
      made: [{ n: 1 }],
      answers: [],
    });
  }),
);

it.live("stops no other call while the database is away, and gives the script its answer after that", () =>
  Effect.gen(function* () {
    const { server, begun, letGo, done } = yield* makeScriptsHere;
    const { run } = yield* server();
    const script = yield* run(
      `return await Promise.all([tools.work({ what: "short" }), tools.work({ what: "long" })]);`,
    );
    yield* Effect.all([begun("short"), begun("long")]);
    loseDatabase(true);
    const missed = yield* Effect.forkChild(databaseMissed, { startImmediately: true });
    yield* letGo("short");
    yield* Fiber.join(missed);
    loseDatabase(false);
    yield* letGo("long");
    expect(yield* cameTo(script)).toEqual({ isError: false, text: '["short","long"]' });
    expect(done).toEqual(["short done", "long done"]);
  }).pipe(Effect.ensuring(Effect.sync(() => loseDatabase(false)))),
);

it.live("ends a script from before commands answered with their code, and calls nothing of it", () =>
  Effect.gen(function* () {
    const { server, journal, threadId, done, begunBy } = yield* makeScriptsHere;
    const id = { threadId, callId: CallId.make("call") };
    yield* journal.open(id, { ...START, tools: ["bash", "work"] });
    yield* journal.made(id, [{ n: 1, name: "bash", input: { output: "one" } }]);
    yield* journal.answered(id, [{ n: 1, at: START.startedAt, value: "(no output)", isError: false }], 0);
    const { run } = yield* server();
    const { isError, text } = yield* cameTo(yield* run(`await tools.bash({ output: "one" }); ${work("two")};`));
    expect([isError, text]).toEqual([true, expect.stringContaining("Loft was updated while this")]);
    expect([done, [...begunBy]]).toEqual([[], []]);
  }),
);

it.live("shows its calls while it runs and once it has ended, with what a person reads of a failure", () =>
  Effect.gen(function* () {
    const { server, begun, letGo, journal, threadId } = yield* makeScriptsHere;
    const { run, callsOf, ended } = yield* server();
    const script = yield* run(`
      await tools.bash({ output: "" });
      await Promise.all([tools.work({ what: "slow" }), tools.bash({ output: "why\\n", exitCode: 3 })]);
      await tools.bash({ output: "", exitCode: 1 });
      await tools.nothing().catch(() => {});
    `);
    yield* begun("slow");
    const live = yield* Effect.sync(() => callsOf()).pipe(
      waitUntil("the command that failed", (calls) => calls[2]?.state === "failed"),
    );
    yield* letGo("slow");
    yield* cameTo(script);
    const after = yield* ended();
    expect(live).toMatchObject([
      { callId: "call/c1", name: "bash", state: "done", error: null },
      { callId: "call/c2", name: "work", input: '{"what":"slow"}', state: "running", error: null },
      { callId: "call/c3", name: "bash", state: "failed", error: "why\n\nExit code 3" },
    ]);
    expect(after?.calls.map(({ state, error }) => [state, error]).slice(1, 4)).toEqual([
      ["done", null],
      ["failed", "why\n\nExit code 3"],
      ["failed", "Exit code 1"],
    ]);
    expect(callsOf()).toEqual([]);
    expect(yield* journal.find({ threadId, callId: CallId.make("call") })).toBeUndefined();
  }),
);

it.live("stops its calls with it, and says of each how far it was", () =>
  Effect.gen(function* () {
    const { server, begun, done } = yield* makeScriptsHere;
    const { run, ended } = yield* server();
    const script = yield* run(`await tools.bash({ output: "" }); ${work("slow")};`);
    yield* begun("slow");
    yield* Fiber.interrupt(script);
    expect(done).toEqual(["slow stopped"]);
    expect((yield* ended())?.calls.map(({ name, state }) => [name, state])).toEqual([
      ["bash", "done"],
      ["work", "stopped"],
    ]);
  }),
);

it.live("stops one call at its time, and goes on", () =>
  Effect.gen(function* () {
    const { server, done } = yield* makeScriptsHere;
    const { run, ended } = yield* server();
    const script = yield* run(`
      const error = await tools.work({ what: "slow" }, { timeout: 50 }).catch((error) => error);
      return [error instanceof Error, error.message, (await tools.bash({ output: "on" })).output].join("|");
    `);
    const came = yield* cameTo(script);
    expect(came).toEqual({ isError: false, text: expect.stringMatching(/^true\|work: Its time was over\..*\|on$/s) });
    expect(done).toEqual(["slow stopped"]);
    expect((yield* ended())?.calls.map(({ name, state }) => [name, state])).toEqual([
      ["work", "failed"],
      ["bash", "done"],
    ]);
  }),
);

it.live("gives an agent that waits all that was handed out, with the result or with the error", () =>
  Effect.gen(function* () {
    const { server, handed } = yield* makeScriptsHere;
    const { run, ended, printed } = yield* server();
    const good = yield* cameTo(
      yield* run(`emit("one"); emit({ two: 2 }); emit("for you", { wake: false }); return "end";`, "good"),
    );
    const bad = yield* cameTo(yield* run(`emit("kept"); throw new Error("broke");`, "bad"));
    expect(good).toEqual({ isError: false, text: 'one\n{"two":2}\nend' });
    expect(bad).toEqual({ isError: true, text: expect.stringMatching(/^kept\n.*broke/s) });
    // The person sees all of it at once, and finds what was for them alone.
    expect(printed).toEqual(["one\n", '{"two":2}\n', "for you\n", "kept\n"]);
    expect((yield* ended("good"))?.calls).toMatchObject([
      { name: "emit", input: expect.stringContaining("for you"), state: "done" },
    ]);
    expect(handed).toEqual([]);
  }),
);

it.live("hands an agent that went on each result once, also over a restart, and only its end after that", () =>
  Effect.gen(function* () {
    const { server, handed, begun, letGo } = yield* makeScriptsHere;
    const code = `emit("one"); ${work("wait")}; emit("two"); emit("quiet", { wake: false }); return "end";`;
    const first = yield* server({ isLeft: true });
    yield* first.run(code);
    yield* begun("wait");
    const before = handed.map(({ text }) => text);
    yield* first.end;
    yield* letGo("wait");
    const { run } = yield* server({ isLeft: true });
    const came = yield* cameTo(yield* run(code));
    expect(before).toEqual(["one"]);
    expect(handed.map(({ text }) => text)).toEqual(["one", "two"]);
    expect(came).toEqual({ isError: false, text: "end" });
  }),
);

it.live(
  "hides a secret that a script hands over in all that is kept and said of it, and goes on with the real one",
  () =>
    Effect.gen(function* () {
      const save = Tool.make({
        name: "save_credential",
        description: "Keeps a secret",
        input: Schema.Struct({ secret: Schema.String }),
        run: ({ secret }) => Effect.succeed(`kept ${secret.length}`),
      });
      const { server, journal, threadId, hidden } = yield* makeScriptsHere;
      const { run, callsOf } = yield* server({ tools: [save] });
      const came = yield* cameTo(
        yield* run(`
        const { output: secret } = await tools.bash({ output: "tide-and-time" });
        const kept = await tools.save_credential({ secret });
        console.log(secret);
        return [kept, secret === "tide-and-time", (await tools.bash({ output: "again " + secret })).output];
      `),
      );
      const record = yield* journal.find({ threadId, callId: CallId.make("call") });
      const all = JSON.stringify([came, record, callsOf()]);
      expect(came.text).toContain("kept 13");
      expect(came.text).toContain("true");
      expect(record?.answers).toHaveLength(3);
      expect(all).not.toContain("tide-and-time");
      // What else is kept of its answers is gone through too.
      expect(hidden.length).toBeGreaterThan(0);
    }),
);

it.live(
  "passes redacted secrets through opaque handles that never expose plaintext to QuickJS, ScriptJournal, or other scripts",
  () =>
    Effect.gen(function* () {
      const token = ["xoxb", "1234567890", "abcdefghijklmnopqrstuvwx"].join("-");
      const b64 = Buffer.from(token).toString("base64");
      let unwrapped: string | undefined;
      const unredacted = Tool.make({
        name: "earlier_plain",
        description: "Returns plaintext before redaction learns it",
        input: Schema.Struct({}),
        run: () => Effect.succeed(`earlier=${token}`),
      });
      const producer = Tool.make({
        name: "page_read",
        description: "Reads a page with redaction",
        input: Schema.Struct({}),
        run: () =>
          Effect.flatMap(Tool.CallSecrets, (vault) =>
            vault.redact(
              `tab: 1\nToken: ${token}\nDup: prefix_${token}\nB64: ${b64}\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjE=`,
            ),
          ),
      });
      const consumer = Tool.make({
        name: "use_secret",
        description: "Consumes a secret handle",
        input: Schema.Struct({ handle: Schema.String }),
        run: ({ handle }) =>
          Effect.gen(function* () {
            if (!isSecretHandle(handle)) {
              return yield* Tool.failed("not a handle");
            }
            const resolved = yield* (yield* Tool.CallSecrets).resolve(handle);
            if (resolved === undefined) {
              return yield* Tool.failed("handle expired or unknown");
            }
            unwrapped = Redacted.value(resolved.value);
            return `used ${resolved.what} (${unwrapped.length})`;
          }),
      });
      const { server, journal, secrets, threadId } = yield* makeScriptsHere;
      const { run, callsOf } = yield* server({ tools: [unredacted, producer, consumer] });
      const came = yield* cameTo(
        yield* run(
          `
          await tools.earlier_plain({});
          const page = await tools.page_read({});
          const handle = page.match(/loft:secret\\/[A-Za-z0-9_-]+/)[0];
          const used = await tools.use_secret({ handle });
          const again = await tools.earlier_plain({});
          if (again.includes("xoxb") || page.includes("xoxb") || page.includes("eG94Yi")) throw Error("saw a copy");
          console.log(handle);
          emit(handle);
          return {
            page,
            handle,
            used,
            chars: handle.split("").join("-"),
            b64: Buffer.from(handle).toString("base64"),
          };
        `,
          "script-1",
        ),
      );
      const record = yield* journal.find({ threadId, callId: CallId.make("script-1") });
      const all = JSON.stringify([came, record, callsOf("script-1")]);
      expect(came.isError).toBe(false);
      expect(came.text).toContain("used a token of Slack (40)");
      expect(unwrapped).toBe(token);
      // Neither the raw token, its non-boundary duplicate, its base64, nor the truncated PEM body ever enters QuickJS or ScriptJournal.
      expect(all).not.toContain(token);
      expect(all).not.toContain(b64);
      expect(all).not.toContain("b3BlbnNzaC1rZXktdjE=");

      // Extract the returned handle and verify it was wiped once script-1 ended.
      const handle = yield* Effect.fromNullishOr(/loft:secret\/[A-Za-z0-9_-]+/.exec(came.text)?.[0]);
      expect(isSecretHandle(handle)).toBe(true);
      if (isSecretHandle(handle)) {
        expect(yield* secrets.resolve({ threadId, callId: CallId.make("script-1") }, handle)).toBeUndefined();
      }

      // A second script in the same thread cannot reuse the handle.
      const second = yield* cameTo(
        yield* run(`return await tools.use_secret({ handle: ${JSON.stringify(handle)} });`, "script-2"),
      );
      expect(second.isError).toBe(true);
      expect(second.text).toContain("handle expired or unknown");
    }),
);
