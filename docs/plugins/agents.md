# For agents

What a plugin can give agents: tools, instructions, skills, and events that wake them. The types are in `packages/plugin/src/server`, each opening in a file of its name.

## Tools

```ts
const read = PluginTool.make({
  name: "read",
  category: "read",
  description: "Reads the launch windows of a pad for one day.",
  input: Schema.Struct({ pad: Schema.String, day: Schema.String }),
  run: ({ pad, day }) => windowsOf(pad, day),
});

Tools.add({ tools: [read], instructions: "Look up launch windows with `launches__read` before you plan a flight." });
```

Agents call it `launches__read`. [Policies](../guide/permissions.md#policies) know it as `launches/read`.

**The category decides who is asked**, so be honest about it:

| Category    | For a tool that                          |
| ----------- | ---------------------------------------- |
| `read`      | only looks                               |
| `write`     | changes something                        |
| `dangerous` | takes something away, or can't be undone |

**Answers and errors.** `run` answers with a text for the agent. To fail, use `Tool.failed` with words that tell the agent what to do instead. If the answer is data, add `output` with a schema and return `{ value }`. Scripts then get the value, and the agent reads it as JSON.

**Keep descriptions short.** They are part of every request to a model. Say once in `instructions` what several tools have in common, and put rare cases into the error that occurs then. What an agent should do next belongs in the answer after which it should do that, such as how to wait for the checks of a pull request in that of `pulls__open`. A tool that few threads need gets `rareFor: "work for later"`. Agents then see only its name, and look it up when they need it.

**Tools discovered at work.** `moreTools` in `Tools.add` gives extra tools for the calling thread, in the same set. Keep their names distinct from the fixed tools and reuse the tool objects until something changes. Loft asks before each message. If a call makes new tools available, `yield* (yield* Caller).refreshTools ?? Effect.void` offers them for the next step too.

**After a restart**, Loft runs a call again only if the tool reads, or says `mayRepeat`. Use `mayRepeat` if you recognize a call by its `callId` and don't do it twice. For all others, the agent is told that nobody knows how far the call got.

| Option                              | For                                                                                                     |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `mayBeUsual`                        | a `dangerous` tool that Loft may offer people to always allow                                           |
| `leavable`                          | calls that take long: the agent can continue with a message meanwhile                                   |
| `shows`                             | a line about the call, a warning, or pictures that go out with it, that the person sees before deciding |
| `set`, in `Tools.add`               | several groups of tools: `pulls__read` instead of `coding__read`                                        |
| `areUseful`, in `Tools.add`         | offering tools only while they make sense                                                               |
| `areForPersonAlone`, in `Tools.add` | leaving tools out while somebody outside has a hand in the work                                         |
| `insteadOfLogin`, in `Tools.add`    | hosts on which your tools stand in for a Git login, and which to use there                              |
| `knownAs`                           | a name without the plugin's ID, such as `schedule`                                                      |

### Run a program in the calling thread

Inside `PluginTool.run`, get an Effect `ChildProcessSpawner` for an attached environment. Leave out `at` for the main or only one. `cwd` starts at the same folder as `bash`. Neither `workspace` nor Loft's own server stands in for a missing environment.

```ts
import * as Tool from "@loft/engine/Tool";
import { Commands } from "@loft/plugin/server/Commands";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as Schema from "effect/Schema";

const status = PluginTool.make({
  name: "status",
  category: "read",
  description: "Show the first twenty changes in a Git checkout.",
  input: Schema.Struct({ at: Schema.optionalKey(Schema.String), cwd: Schema.optionalKey(Schema.String) }),
  run: Effect.fnUntraced(function* ({ at, cwd }) {
    const commands = yield* Commands;
    const spawner = yield* commands.spawner({ at });
    const changes = ChildProcess.make("git", ["status", "--short"], { cwd }).pipe(
      ChildProcess.pipeTo(ChildProcess.make("head", ["-20"])),
    );
    return yield* spawner.string(changes).pipe(Effect.mapError(Tool.toFailure));
  }),
});
```

**Streams.** `spawner.spawn(command)` gives a handle in your scope. You can also yield the command itself. For instance, inside `run`, with `Stream` from `effect/Stream` and `ChildProcessSpawner` from `effect/process/ChildProcessSpawner`:

```ts
const count = Effect.fnUntraced(function* () {
  const spawner = yield* (yield* Commands).spawner();
  const command = ChildProcess.make("wc", ["-c"], { stderr: "ignore" });
  return yield* Effect.gen(function* () {
    const process = yield* command;
    yield* Stream.run(Stream.make(new TextEncoder().encode("hello")), process.stdin);
    const text = yield* Stream.mkString(Stream.decodeText(process.stdout));
    return `${yield* process.exitCode}: ${text.trim()}`;
  }).pipe(Effect.provideService(ChildProcessSpawner, spawner), Effect.scoped, Effect.mapError(Tool.toFailure));
});
```

- Use `streamLines` or `streamString` for long output. With a handle, read both pipes as the program runs, or ignore unused output. The daemon pushes output without waiting for the reader. A backlog over 128 chunks or 8 MiB per pipe fails the process with `WouldBlock` rather than silently dropping bytes. The daemon acknowledges queueing input, not reading it. Each stdin, including a pipeline link, therefore accepts at most 8 MiB or 8192 nonempty writes **in total**. Exceeding either limit fails with `WouldBlock`. For larger transfers, use files or a pipeline inside an explicit shell on the environment. Closing the scope, also on `Effect.timeout` or cancellation, stops its process groups. They don't survive a disconnect.
- `stdin` accepts a byte stream, `stdout` and `stderr` accept sinks. Pipe `stdout`, `stderr` or `all` to `stdin`. `env` replaces the environment's variables unless `extendEnv: true`. Pass literal arguments; to run a script, name the shell explicitly, as in `ChildProcess.make("bash", ["-c", "git status | head -20"])`.
- `pid` is the remote process ID reported by the daemon, which can be a wrapper. Use `exitCode` and `kill()`; the transport can't report signals or implement `exitStatus`, individual signals, `unref`, detached processes, host descriptors or additional file descriptors.
- Loft checks the whole pipeline separately from the tool, even for a `read` tool. Give credential names with `{ at, credentials: { TOKEN: "loft/token" } }`. They apply to every stage and are masked in plugin-visible output, not on private pipes between programs. A live pipe masks possible secret prefixes at chunk boundaries too, so it can return a prompt without waiting for more bytes. When Loft needs an OS sandbox, both APIs reject environment overrides, including credentials, to protect the sandbox launcher. Never put secrets in `env`, arguments or scripts: those are shown for approval. `Redacted` values and signing keys aren't accepted here.

**A command that survives a restart.** Use a kept terminal instead of a scoped process. The thread and call ID identify one operation. Loft runs the tool again, so do no other work that can't be repeated. Each codemode subcall has its own call ID. Use the same command, credentials, timeout, folder and environment on re-entry. A different operation or environment is refused.

Loft guarantees **at most one launch attempt**, not exactly one execution. It records the attempt before sending it. After restart it uses the stored terminal ID or looks for the launch tag in that environment. If another server has already claimed the launch, a new follower checks for the ID or tag for up to five seconds, or until the original deadline if sooner. If neither appears, Loft reports uncertainty instead of trying again. A late reply triggers a best-effort stop, but the command may still be running. That includes a crash after claiming the launch but before sending it. Check the result before starting a new call. A completed call returns its stored result. `timeoutSeconds` keeps its original deadline across restarts; where the environment can't be reached by then, Loft stops the command once it can.

```ts
const build = PluginTool.make({
  name: "build",
  category: "write",
  mayRepeat: true,
  leavable: true,
  description: "Build the project.",
  input: Schema.Struct({ at: Schema.optionalKey(Schema.String) }),
  run: Effect.fnUntraced(function* ({ at }) {
    const commands = yield* Commands;
    const result = yield* commands.startOrAttach(ChildProcess.make("pnpm", ["build"]), { at });
    return `Exit ${result.exitCode}\n${result.output}`;
  }),
});
```

Set `leavable: true` for long builds. Otherwise the ordinary 11-minute tool limit still applies even with a longer command timeout.

The terminal streams to the call and returns the end of its combined output, not separate pipes. It takes one program with literal arguments and optional `cwd`, run through Bash. Pass `credentials` or `timeoutSeconds` beside `at`. Pipelines, live streams, sinks and other process options are refused before launch.

### When the category says too little

A tool can say itself what a call is about to do. It is then decided target by target, and the person is asked once about all that's left:

```ts
const PUSH = PluginTool.makeAction({ plugin: "branches", name: "push", does: "push to" });

PluginTool.make({
  name: "push",
  category: "write",
  asks: {
    action: PUSH,
    of: ({ branches }) =>
      Effect.succeed(
        branches.map((target) => ({
          target,
          detail: `Push to ${target}`,
          category: target === "main" ? "dangerous" : "write",
        })),
      ),
  },
  …,
});
```

- `group` beside `target` is what people have put it into, or several of these, the nearest first. Rules can name it in place of each target.
- `detailAs` of the action says what `detail` is, if it comes from you and not from the agent: a `command`, or a `diff` as Git writes it. The card then shows it as that.
- Without any target, nobody is asked.
- `does` is the sentence for this one call, after "Allow the agent to", if that of the action says too little: "push 2 commits to main of acme/app".
- `of` runs again after the answer, which may take days. If the call would do something else by then, it fails.
- `isForPerson` means that only the person can allow it: no level and no approver.
- `mayBeForOthers` beside `action` means that the person may let others ask for it in a chat. Without it, the person is always asked then.
- To send something in the person's name, give the target a `letter`. The card then shows the text as it will be sent, and the person can change it. `run` gets the result as `call.letter`.
- `isForOutside` tells you that somebody other than the person has a hand in the call. Then say everything it does, and refuse to send anything in the person's name.

## Tell agents something

`Told` adds to what agents read without asking for it. `when` decides how often, and with that what it costs. Providers charge little for the part of a request that stays the same, so nothing that changes belongs in the instructions.

```ts
Told.add(
  { id: "sprint", title: "This sprint", when: "session", text: goalOfSprint },
  { id: "build", title: "The last build", when: "message", text: stateOfBuild },
);
```

| `when`    | Asked                                           | Told                                                                                                          |
| --------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `session` | when an agent begins, or continues after a rest | in the instructions, unchanged until the next rest                                                            |
| `message` | before each message                             | with the message, and only if it changed                                                                      |
| `place`   | before each message                             | in the instructions, for notes about a repository or environment. Loft decides when a new version is worth it |
| `spoken`  | when a message names something                  | with that message, once for each thing                                                                        |
| `changes` | before each message                             | with the message, and only what is new since the agent was told last                                          |

**What is told once** and then no more, such as that a pull request was merged, is for `changes`. `tellSince` gets what the agent knows, as your plugin described it the last time in `known`, and answers with the words for what is new and with what is known then. Loft keeps that with the session, so it holds after a restart and for a fork. `lastSaid` is when the agent last did something: `plugins/clock` tells by it that hours have passed. With `isForgotten`, the agent may have lost what it was told, as the thread was compacted or another harness took over.

A text that fails or takes longer than three seconds is left out. One of more than 20,000 characters is cut.

**Mark what others wrote.** Your plugin's words count as instructions. Pass text from outside through `outside` of `@loft/plugin/server/outside`, so that no stranger can give orders.

## Skills

For a task that needs more words than a description has:

```ts
Skills.add({ name: SkillName.make("launches-planning"), description: "…", instructions: "# Plan a flight\n\n…" });
```

Its name begins with the plugin's ID. It is On wherever agents have the plugin, until somebody chooses something else.

## Put something into a thread

Define a kind of item for both halves:

```ts
export const NOTICE = makeItemKind({
  plugin: "launches",
  name: "notice",
  version: 1,
  data: Schema.Struct({ pad: Schema.String, text: Schema.String }),
  text: ({ text }) => text, // plain words: searched, and shown if the plugin is off
});
```

In the server, say what the model reads, and add one:

```ts
Items.add(readAs(NOTICE, ({ text }) => ({ notes: [], data: { text } })));

yield * threads.add(threadId, [{ key: "pad-2:2026-12-28", item: NOTICE.make(data) }], { wakes: true, remember });
```

- **`data`** is marked as a stranger's words. Only `notes` count as instructions, so never put anything from outside there.
- **`wakes`** wakes the agent when it rests. Without it, the agent reads the item with its next message.
- **`key`** counts once in a thread. What `remember` writes to your tables is stored together with the item, or not at all.
- **Items never change.** If the form of `data` changes, raise `version` and convert old ones with `older`.

How it looks is up to the [web half](app.md#items-and-calls).

## Begin work

`Work` has an agent do something when nobody asks:

```ts
yield * work.begin({ title, place: { projectId }, model: null, effort: null, asking: { text, standing } });
yield * work.send(threadId, `${id}:${time}`, { text, standing }); // once for each key
```

This isn't the person's word, and agents know that. Models, permissions and limits are those of the project.

**`standing`** says on whose behalf it is. Get it from `reachOf` for a tool call, or from `Asker` for a request, and store it with whatever you do later. This way an app with few rights can't get more through your plugin. For somebody in a chat, use `standingFor`, and say in `limitsAt` where the person sets their level: their name leads there.

Within a transaction of your plugin, `begin` and `send` are part of it.

**At a time:** `makeDueRows` of `@loft/database/dueRows` handles each row of a table when its time comes, once, even with two servers or after a restart.

**`Waits`** tells Loft what of yours will wake a thread. The person sees it above the message field, and Loft knows whether to wait for it. `watch` is work (such as CI) that stops holding up an answer on Stop. `notify` wakes the thread without holding up an answer.

**`Threads.some`** reads a batch of threads by ID, including finished subagents that are no longer in the app. It skips those that are gone.

**`Threads.putAway`** says which threads a person has settled, themselves or with their project. Don't ask anybody outside for those, and begin nothing there. `putAways` tells when one may be back. What you add with `wakes` waits by itself until then. For what begins new threads, ask `Projects.settled`.

**`Wants`** has the person notified of a thread that needs them, where the agent itself asks nothing. `plugins/problems` does this for an agent that is blocked. Answer from your own tables, and call `changed` once something is stored:

```ts
yield * wants.changed(threadId);
```

**`Outcomes`** tells Loft whether the work of a project is done, so that the project [settles by itself](../guide/projects.md#snooze-and-settle):

```ts
Outcomes.addMade(
  Effect.map(LaunchStore, (store) => ({
    all: Effect.map(ask(store.launches), (all) =>
      all.map(({ projectId, name, launchedAt }) =>
        launchedAt === null
          ? { _tag: "NotYet", projectId, because: `${name} is on the pad` }
          : { _tag: "Done", projectId, at: launchedAt, because: `${name} launched` },
      ),
    ),
  })),
);
```

- A project settles some time after `at` if nothing else happens there. The person chooses how long, an hour if they don't.
- "Not yet" wins over every "done", also of other plugins. You can say both of one project: its row then reads "Tide watch launched · notes not saved".
- With `threadId`, it is said of that thread alone, which settles by the same rules, and nothing of the project. Say it beside what the project has come to.
- With `usedBy`, "not yet" only counts once those other projects are settled. Say it of something that several keep together, such as a sandbox.
- With `isPlanned`, "not yet" also keeps the project from settling after some days. Say it where something of yours begins there by itself.
- The person reads `because` in the row, so keep it to a few words.
- If your mark in `thread.row` shows what the work came to, give it the attribute `data-tells-outcome`. Where this mark is shown, the row then leaves out the `because` of "done".
- Say nothing of a project you know nothing about.
- Answer from your own tables. Loft asks often, and again when one of your `topics` changes, except `statuses`.
- Don't say whether an agent works, waits or asks. Loft knows that.

`plugins/coding` says it for pull requests, and `plugins/automation` for what is planned.

**`Versions`** knows the version of Loft, and which plugin a tool belongs to.

**`AboutThreads`** adds a line to what an agent reads first when it looks at another thread, such as how its pull request stands. Answer with what you know already, and say how old it is.

## Ask a model

`Models` asks one beside the thread, for a small job:

```ts
const { answer } = yield * models.ask({ of: { threadId }, task: TASK, instructions, text });
```

`askFor` answers by a schema. The task is a name and a title that both halves share. Add it to `ModelTasks` in the app, and people choose a model for it in **Settings → Models**.

## When a thread rests, begins or ends

|                                 |                                                                                                                              |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `Rests`                         | runs an effect while a thread rests, until it continues. `plugins/compaction` compacts just before the provider's cache ends |
| `Returns`                       | decides whether to compact when a person comes back later                                                                    |
| `Balancers`                     | picks the model of a new thread, for a profile that goes by limits. `plugins/usage` does                                     |
| `begun`, `settled` of `Threads` | streams of threads that begin and end                                                                                        |
| `ended` of `Threads`            | what the person asked last and what the agent answered, for suggesting the next step                                         |
| `Spending`                      | is told of all tokens and costs, as `plugins/usage` needs them                                                               |

## Answer in place of the person

`Approvers` takes a plugin that is asked before the person is, where no level or hard rule asks, and nobody else has a hand in the work. It gets what the agent wants to do and `steps`: what the person has set for approvers, what they have said, what agents have passed on between, and what others said that the request goes by. It allows, refuses, or leaves it to them. To allow or refuse, it names the step it goes by. If that isn't the person's own word, or was set for a project that not all of the work is in, they are asked all the same. `plugins/approver` does this with a small model.

When a person declines a card with a note, the `Said` step has their answer in `declined`, the earlier request in `answering` and their note in `text`. Don't take a correction for a refusal of the corrected request. Ask if you aren't sure.

`decideForOthers` is the same for what others ask an agent for, where the person lets them. It gets what is about to be done, the people, their messages and what the person lets each of them ask for. It allows or leaves it to the person, and never refuses. To allow, it names the message and the leaves it goes by. Loft checks both and asks the person if they don't fit. Without `decideForOthers`, the person is asked.

If your plugin sends messages into threads with `Work`, `Origins` says what they go back to: the call of an agent that wanted it, or the time when the person last said so. Then an approver gets the person's words from there, too. Say nothing for a message you don't know anymore. `plugins/automation` does this for reminders.

`WhoIs` says who somebody is to the person, by their account in a service: a name, and what the person wrote of them. An approver gets that beside what they said. Go by the account alone, and never by a name. `plugins/contacts` does this.

## Hand over a thread

When a thread continues on another harness, the new agent gets a record. `Handovers` adds another way to do this. `plugins/handover` has two: a summary, and a brief.

## A harness

`Engines` takes a program that runs agents. This is the largest thing a plugin can add. The contract is `packages/engine/src/Engine.ts`, and `engineContract` of `@loft/engine/testing/engineContract` tests it. `plugins/pi` runs in the server, `plugins/opencode` talks to a program elsewhere.

If people sign in to the program themselves, use `Harnesses` as well. `HarnessHome` installs it on its server, and `HarnessTools` gives it Loft's tools.
