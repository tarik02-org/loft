/* oxlint-disable loft/tests-wait -- No test: it lets real servers work in real time, and what takes too long is what it looks for. */
import Undici from "@effect/platform-node/Undici";
import { databaseNow } from "@loft/database/time";
import { LevelId } from "@loft/domain/LevelId";
import type { PluginId } from "@loft/domain/Plugin";
import type { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Thread } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeAuthenticator } from "../support/fakes/authenticator.ts";
import { DEMO } from "./pair.ts";
import type { Pair } from "./pair.ts";

const LOOK = "500 millis";
/** What an open page may be later than somebody who asks again and again. */
const LATE_MS = 10_000;
const CHAT_MS = 30_000;
const AUTOMATIONS = 4;

const wait = <A, E, R>(look: Effect.Effect<A, E, R>, isSo: (found: A) => boolean) =>
  Effect.repeat(look, { schedule: Schedule.spaced(LOOK), until: isSo });
const isOver = ({ state, leftCalls }: Thread) => state === "idle" && leftCalls === undefined;
const pressedOf = (pressed: number) => (pressed === 0 ? "" : ` Continue ×${pressed}`);
const decodeChallenge = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ challenge: Schema.String })));
const decodeAutomation = Schema.decodeUnknownEffect(Schema.Struct({ id: Schema.String }));
const decodeRuns = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ state: Schema.String, detail: Schema.NullOr(Schema.String), threadId: Schema.NullOr(ThreadId) }),
  ),
);

export const JOBS = [
  "chat",
  "command",
  "steps",
  "subagents",
  "answer",
  "question",
  "automation",
  "terminal",
  "upload",
  "signIn",
] as const;
export type JobName = (typeof JOBS)[number];
/** Begins something before it happens, and answers with what sees it to its end and says how that went. */
type Job = Effect.Effect<{ readonly finish: Effect.Effect<string, unknown> }, unknown, Scope.Scope>;

/** What people and agents do at Loft, each with words of its own by which it is found again. */
export const makeWork = Effect.fn("makeWork")(function* ({ person, machine, environment, sql }: Pair) {
  const fs = yield* FileSystem.FileSystem;
  const { loft, patiently, items } = person;
  const marks = `${machine.home}/marks`;
  const findings = yield* Ref.make<ReadonlyArray<string>>([]);
  const threads = yield* Ref.make<ReadonlyArray<ThreadId>>([]);
  let words = 0;

  const word = (kind: string) => `${kind}-${(words += 1)}-${crypto.randomUUID().slice(0, 6)}`;
  const find = (what: string) => Ref.update(findings, (all) => [...all, what]);
  const marked = Effect.fnUntraced(function* (mark: string) {
    const text = yield* Effect.orElseSucceed(fs.readFileString(marks), () => "");
    return text.split("\n").filter((line) => line === mark).length;
  });
  /** What is done `times` times, and says so in a file, whoever it is asked by. */
  const once = Effect.fnUntraced(function* (mark: string, what: string, isBroken = false) {
    const times = yield* marked(mark);
    yield* times === 1 || (isBroken && times === 0) ? Effect.void : find(`${what} ran ${times} times (${mark})`);
  });

  const newThread = Effect.fnUntraced(function* (text: string) {
    const newId = crypto.randomUUID();
    const thread = yield* patiently(
      loft["threads.start"]({
        newId,
        place: { parentId: null, environmentIds: [environment.id] },
        model: DEMO,
        effort: null,
        level: LevelId.make("full"),
        message: { text, attachmentIds: [] },
      }),
    );
    yield* Ref.update(threads, (all) => [...all, thread.id]);
    return thread;
  });
  const rowOf = (threadId: ThreadId) =>
    Effect.flatMap(patiently(loft["threads.some"]({ threadIds: [threadId] })), ([row]) =>
      row === undefined ? Effect.die(new Error(`${threadId} is gone`)) : Effect.succeed(row),
    );

  /** Presses Continue where a server's end broke an answer off, and counts that. */
  const rest = Effect.fn("Work.rest")(function* (threadId: ThreadId) {
    let pressed = 0;
    yield* wait(
      Effect.tap(rowOf(threadId), ({ state }) => {
        if (state !== "failed" || pressed >= 3) {
          return Effect.void;
        }
        pressed += 1;
        return Effect.ignore(patiently(loft["threads.goOn"]({ newId: crypto.randomUUID(), threadId })));
      }),
      isOver,
    );
    return pressed;
  });

  /** Of all the thread has: an open page has only the end of it. */
  const answersIn = Effect.fnUntraced(function* (threadId: ThreadId, text: string) {
    const [row = { said: 0, answered: 0 }] = yield* sql<{ said: number; answered: number }>`
      SELECT count(*) FILTER (WHERE i.kind = 'User' AND i.head->>'text' = ${`= ${text}`})::int AS said,
        count(*) FILTER (WHERE i.kind = 'Assistant' AND i.head->>'text' = ${text})::int AS answered
      FROM items i JOIN branches b ON b.id = i.branch_id WHERE b.thread_id = ${threadId}
    `;
    return row;
  });
  const holderOf = (threadId: ThreadId) =>
    Effect.map(
      sql<{ holder: string }>`SELECT holder FROM thread_leases WHERE thread_id = ${threadId}`,
      ([row]) => row?.holder,
    );
  /** Whether another server has it since. */
  const movedSince = Effect.fnUntraced(function* (threadId: ThreadId, before: string | undefined) {
    return (yield* holderOf(threadId)) === before ? "" : " at another server";
  });
  /** The stand-in for a model does not go on with a broken answer when it is asked to, so that one may have none. */
  const answeredOnce = Effect.fnUntraced(function* (threadId: ThreadId, text: string, isBroken = false) {
    const { said, answered } = yield* answersIn(threadId, text);
    yield* said === 1 && (answered === 1 || (isBroken && answered === 0))
      ? Effect.void
      : find(`The message ${text.slice(0, 30)} is there ${said} times and answered ${answered} times in ${threadId}`);
  });

  /** Somebody who writes the next message once the last one is answered. Says what the longest answer took. */
  const chat = Effect.gen(function* () {
    const page = yield* person.openPage();
    const { id } = yield* newThread("= hello");
    yield* rest(id);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const began = Date.now();
      const took: Array<number> = [];
      const said: Array<string> = [];
      const broken = new Set<string>();
      let pressed = 0;
      while (Date.now() - began < CHAT_MS) {
        const text = word("chat");
        const at = Date.now();
        said.push(text);
        yield* page.send(id, `= ${text}`);
        const asked = Effect.gen(function* () {
          // It may say that it rests before it has heard the message.
          const answered = answersIn(id, text).pipe(Effect.map((found) => found.answered > 0));
          const ended = Effect.gen(function* () {
            const more = yield* rest(id);
            pressed += more;
            if (more > 0) {
              broken.add(text);
            }
            return (yield* answered) || more > 0;
          });
          yield* wait(ended, (hasEnded) => hasEnded);
          if (broken.has(text)) {
            return;
          }
          yield* Effect.sleep(LATE_MS);
          yield* find(`An open page did not show the answer ${text} ${LATE_MS / 1000} s after it was there in ${id}`);
        });
        yield* Effect.raceFirst(page.seen(id, text), asked);
        took.push(Date.now() - at);
        yield* Effect.sleep("300 millis");
      }
      yield* rest(id);
      yield* Effect.forEach(said, (text) => answeredOnce(id, text, broken.has(text)), { discard: true });
      return `${said.length} messages, the longest wait ${Math.round(Math.max(...took) / 100) / 10} s${page.broken() === 0 ? "" : ` refused ×${page.broken()}`}${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** A command that runs while it happens. */
  const command = Effect.gen(function* () {
    const mark = word("command");
    const { id } = yield* newThread(`$ echo begin-${mark} >> ${marks}; sleep 8; echo ${mark} >> ${marks}`);
    yield* wait(marked(`begin-${mark}`), (times) => times > 0);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      yield* once(`begin-${mark}`, "A command");
      yield* once(mark, "The end of a command");
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** Commands one after the other, some of which fall into what happens. */
  const steps = Effect.gen(function* () {
    const mark = word("steps");
    const all = Array.from({ length: 10 }, (_, nth) => `${mark}-${nth}`);
    const { id } = yield* newThread(all.map((one) => `$ sleep 1; echo ${one} >> ${marks}`).join("\nthen "));
    yield* wait(marked(`${mark}-1`), (times) => times > 0);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      yield* Effect.forEach(all, (one) => once(one, "A step", pressed > 0), { discard: true });
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  const subagents = Effect.gen(function* () {
    const own = [word("sub"), word("sub")];
    const { id } = yield* newThread(
      own.map((mark) => `& $ echo begin-${mark} >> ${marks}; sleep 6; echo ${mark} >> ${marks}`).join("\n"),
    );
    yield* Effect.forEach(own, (mark) => wait(marked(`begin-${mark}`), (times) => times > 0), { discard: true });
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      yield* Effect.forEach(own, (mark) => wait(marked(mark), (times) => times > 0), { discard: true });
      const reports = Effect.map(
        patiently(items(id)),
        (all) => all.filter(({ content }) => content._tag === "Report").length,
      );
      yield* wait(reports, (count) => count >= own.length);
      const pressed = yield* rest(id);
      yield* Effect.forEach(own, (mark) => once(mark, "A subagent's command"), { discard: true });
      const told = yield* reports;
      yield* told === own.length ? Effect.void : find(`${own.length} subagents were reported ${told} times in ${id}`);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** An answer that is being written while it happens. */
  const answer = Effect.gen(function* () {
    const text = `${word("long")} ${"pears and quinces ".repeat(150)}end`;
    const { id } = yield* newThread(`= ${text}`);
    yield* Effect.sleep("1 second");
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      const pressed = yield* rest(id);
      yield* answeredOnce(id, text, pressed > 0);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** A question that was asked before, and that two tabs answer at once. */
  const question = Effect.gen(function* () {
    const input = {
      questions: [{ name: "Colour", question: "Which?", choices: [{ label: "Red" }, { label: "Blue" }] }],
    };
    const { id } = yield* newThread(`! ask_person ${JSON.stringify(input)}`);
    const asked = Effect.map(patiently(loft["requests.ofThread"]({ threadId: id })), ([first]) => first);
    yield* wait(asked, (found) => found !== undefined);
    const holder = yield* holderOf(id);

    const finish = Effect.gen(function* () {
      yield* Effect.sleep("2 seconds");
      const request = yield* asked;
      if (request === undefined) {
        return yield* Effect.die(new Error("The question is gone"));
      }
      const say = patiently(
        loft["requests.answer"]({ requestId: request.id, answer: { _tag: "Said", said: [{ chosen: ["Blue"] }] } }),
      );
      const answers = yield* Effect.all([Effect.exit(say), Effect.exit(say)], { concurrency: 2 });
      yield* answers.some(({ _tag }) => _tag === "Success") ? Effect.void : find(`No tab could answer in ${id}`);
      const pressed = yield* rest(id);
      const results = (yield* patiently(items(id))).filter(
        ({ content }) => content._tag === "ToolResult" && content.name === "ask_person",
      );
      yield* results.length === 1 ? Effect.void : find(`A question has ${results.length} results in ${id}`);
      return `${pressedOf(pressed)}${yield* movedSince(id, holder)}`;
    });
    return { finish };
  });

  /** One that is due while it happens. */
  const automation = Effect.gen(function* () {
    const mark = word("due");
    // One after the other, from just before it happens on.
    const due = Date.now() + 8000 + 2000 * (words % AUTOMATIONS);
    const save = {
      newId: crypto.randomUUID(),
      projectId: null,
      title: mark,
      prompt: `$ echo ${mark} >> ${marks}`,
      trigger: { _tag: "Once", at: due },
      destination: {
        _tag: "NewProject",
        environmentIds: [environment.id],
        model: DEMO,
        effort: null,
        level: "full",
      },
      isOn: true,
    };
    const { id } = yield* Effect.flatMap(patiently(person.automation("create", save)), decodeAutomation);

    const finish = Effect.gen(function* () {
      const runs = Effect.flatMap(patiently(person.automation("runs", { automationId: id })), decodeRuns);
      const [run] = yield* wait(runs, (found) => found.length > 0);
      const late = Date.now() - due;
      yield* run?.state === "Started" && run.threadId !== null
        ? Effect.void
        : find(`An automation did not start: ${run?.state ?? ""} ${run?.detail ?? ""}`);
      const pressed = run === undefined || run.threadId === null ? 0 : yield* rest(run.threadId);
      yield* once(mark, "An automation", pressed > 0);
      const { length } = yield* runs;
      yield* length === 1 ? Effect.void : find(`An automation has ${length} runs (${mark})`);
      return `begun ${Math.round(late / 100) / 10} s late${pressedOf(pressed)}`;
    });
    return { finish };
  });

  /** The screen of a terminal as a tab has it: what was printed before comes again with each connection. */
  const typed = (terminalId: string, line: string, wanted: string) =>
    Effect.callback<void, { readonly _tag: "NotAnswered" }>((resume) => {
      let screen = "";
      const socket = new Undici.WebSocket(`${person.origin.replace("http", "ws")}/api/terminals/${terminalId}/socket`, {
        headers: { cookie: person.cookie() },
      });
      socket.binaryType = "arraybuffer";
      const isThere = () => screen.includes(wanted);
      let hasTyped = false;
      socket.addEventListener("message", ({ data }) => {
        if (!(data instanceof ArrayBuffer)) {
          return;
        }
        screen += Buffer.from(data).toString();
        // An empty one comes after all that was there before.
        if (data.byteLength === 0 && !hasTyped && !isThere()) {
          hasTyped = true;
          socket.send(JSON.stringify({ _tag: "Input", data: `${line}\n` }));
        }
        if (isThere()) {
          resume(Effect.void);
        }
      });
      const gone = () => resume(Effect.fail({ _tag: "NotAnswered" }));
      socket.addEventListener("close", gone);
      socket.addEventListener("error", gone);
      return Effect.sync(() => socket.close());
    });
  const terminal = Effect.gen(function* () {
    const { projectId } = yield* newThread("= terminal");
    const shell = yield* patiently(
      loft["terminals.open"]({
        newId: crypto.randomUUID(),
        projectId: projectId satisfies ProjectId,
        environmentId: environment.id,
      }),
    );
    const type = (line: string, wanted: string) =>
      // The app leaves one as soon as its own connection finds that nobody answers.
      patiently(Effect.timeout(typed(shell.id, line, wanted), "10 seconds"));
    yield* type("echo before-$((40 + 2)); export KEPT=kept", "before-42");

    const finish = Effect.gen(function* () {
      yield* Effect.sleep("1 second");
      yield* type("echo after-$((40 + 2))-$KEPT", "after-42-kept");
      yield* type("", "before-42");
      yield* patiently(loft["terminals.close"]({ terminalId: shell.id }));
      return "";
    });
    return { finish };
  });

  /** A file of which a half is there as it happens. */
  const upload = Effect.gen(function* () {
    const bytes = new Uint8Array(3_000_000).map((_, nth) => (nth * 7919) % 251);
    const half = 1_500_000;
    const tus = { "tus-resumable": "1.0.0" };
    const part = { ...tus, "content-type": "application/offset+octet-stream" };
    const begun = yield* patiently(
      person.once("POST", "/api/uploads", {
        headers: {
          ...part,
          "upload-length": String(bytes.length),
          "upload-metadata": `filename ${Buffer.from("pears.bin").toString("base64")}`,
        },
        body: bytes.subarray(0, half),
      }),
    );
    const path = begun.header("location");

    const finish = Effect.gen(function* () {
      const more = Effect.gen(function* () {
        const head = yield* person.once("HEAD", path, { headers: tus });
        const offset = Number(head.header("upload-offset"));
        if (head.status !== 200) {
          return yield* Effect.die(new Error(`An upload that was begun answers ${head.status}`));
        }
        if (offset < bytes.length) {
          const sent = yield* person.once("PATCH", path, {
            headers: { ...part, "upload-offset": String(offset) },
            body: bytes.subarray(offset),
          });
          return sent.status;
        }
        return 204;
      });
      yield* wait(patiently(more), (status) => status === 204);
      const { bytes: back } = yield* patiently(person.once("GET", `/api/attachments/${path.split("/").at(-1) ?? ""}`));
      yield* Buffer.compare(back, bytes) === 0 ? Effect.void : find(`A file came back as another one: ${path}`);
      return `from ${half} of ${bytes.length}`;
    });
    return { finish };
  });

  const authenticator = yield* makeAuthenticator({ counts: false });
  const challenge = Effect.flatMap(person.post("/api/auth/challenge", {}), ({ bytes }) =>
    Effect.orDie(decodeChallenge(Buffer.from(bytes).toString())),
  );
  const addPasskey = Effect.gen(function* () {
    const credential = yield* authenticator.create((yield* challenge).challenge, person.origin);
    const { status } = yield* person.post("/api/auth/passkeys", { name: "Key", credential });
    yield* status === 204 ? Effect.void : find(`A passkey was not added: ${status}`);
  });
  const signIn = Effect.succeed({
    finish: Effect.gen(function* () {
      const tries = yield* Ref.make(0);
      const attempt = Effect.gen(function* () {
        yield* Ref.update(tries, (count) => count + 1);
        const given = yield* authenticator.get((yield* challenge).challenge, person.origin);
        return (yield* person.post("/api/auth/sign-in/passkey", given)).status;
      });
      const status = yield* patiently(attempt);
      yield* status === 204 ? Effect.void : find(`A passkey was refused: ${status}`);
      return `${yield* Ref.get(tries)} tries`;
    }),
  });

  /** What no job looks at: threads that say they work, or have something that no agent has heard, and why that may be. */
  const leftOver = Effect.gen(function* () {
    const left = yield* sql<{ id: string; state: string; unheard: number; lease: string }>`
      SELECT t.id::text, t.state, (
        SELECT count(*)::int FROM thread_inbox i WHERE i.thread_id = t.id AND i.delivered_at IS NULL
      ) AS unheard, coalesce((
        SELECT 'epoch ' || l.epoch || ', over in ' || round(extract(epoch FROM l.expires_at - ${databaseNow})) || ' s'
        FROM thread_leases l WHERE l.thread_id = t.id
      ), 'none') AS lease
      FROM threads t WHERE t.state = 'running' OR t.id IN (SELECT thread_id FROM thread_inbox WHERE delivered_at IS NULL)
    `;
    yield* Effect.forEach(
      left,
      (one) => find(`${one.id} is ${one.state}, has ${one.unheard} messages to hear, and its lease is ${one.lease}`),
      { discard: true },
    );
  });

  /** Whether both servers run a plugin: each request comes to the next one. */
  const isEverywhere = Effect.fn("Work.isEverywhere")(function* (id: PluginId) {
    const plugins = loft["plugins.watch"]().pipe(Stream.runHead, Effect.flatMap(Effect.fromOption));
    const seen = yield* Effect.all([patiently(plugins), patiently(plugins)]);
    const isRunning = seen.every((all) => all.some((one) => one.id === id && one.state._tag === "Running"));
    yield* isRunning ? Effect.void : find(`The plugin ${id} does not run at both servers`);
  });

  const jobs: Readonly<Record<JobName, Job>> = {
    chat,
    command,
    steps,
    subagents,
    answer,
    question,
    automation,
    terminal,
    upload,
    signIn,
  };
  return { jobs, addPasskey, leftOver, isEverywhere, find, findings, threads };
});
export type Work = Effect.Success<ReturnType<typeof makeWork>>;
