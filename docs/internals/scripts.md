# Scripts

`codemode` is a tool with which an agent writes JavaScript that calls its other tools. It is in `server/src/scripts`, and works the same on every harness.

A script runs in QuickJS, in WebAssembly, in a thread of its own. It reaches nothing but the tools. Every call is decided by [Access](access.md) as if the agent had made it.

## Going on after a restart

Scripts can run for hours, so they survive a restart. There are no snapshots. Instead, `ScriptJournal` keeps every call and answer:

1. A call is written before it is made, and an answer before the script sees it.
2. The script gets one answer at a time, so their order decides everything it does.
3. Its clock stands still between answers, and its random numbers come from a seed.
4. To continue, it runs from the start and gets the same answers in the same order. A call without an answer is made again if its tool is `resumable`. Otherwise the script gets an error.
5. If it then calls something else than before, it ends with an error, and nothing is called.

An update is such a restart. A script goes on in the server before for as long as it waits for a call that only that one can finish, and then continues in the new one.

**Why no snapshots?** A `kill -9` loses them unless one is taken after each answer, which can be megabytes. They also belong to one build of the sandbox.

## What a script gets

- **A value**, if the tool has a schema for its answer, and otherwise text. `api()` shows the types. Nothing is parsed by guessing.
- **From `bash`** the output and the exit code, whatever it is. It throws only if there is no code.
- **An error** begins with the name of the tool, as a script may have made many calls.
- **`wait_for_threads`** waits for subagents and other threads. Each answer goes to the script or to its agent, never to both.
- **`emit`** hands out results before the end. `emit(value, { wake: false })` is for the person alone.
- **`say(markdown)`** writes a message from the agent in the thread. It goes into history in the same transaction as its call, only on the first insert. It neither depends on a turn still running nor starts one. Outside of scripts there is the [tool `say`](harnesses.md#a-message-while-calls-run), which scripts don't get.
- **`done({ wake: false })`** as the last call of a `background: true` script with no result skips the wake on success. The thread shows the outcome and the calls without a new turn. An error, a timeout or an ordinary return wakes the agent, and `emit` still sends its own messages.

There are no timers, modules, network or `process`. A script that uses one is told what to do instead (`explain.ts`).

## Waiting for checks

The coding plugin offers `tools.wait_for_pull` in scripts. It answers once checks pass or fail, or the pull request closes or merges. Without checks it waits. Give it a timeout if necessary. It uses the same streams and rounds as `pulls__watch` but doesn't start or replace a watch that wakes the agent. A separate watch still wakes it. Stopping the call drops its registration. Losing access to the account or removing the link fails the wait. On replay an unanswered call reads the current state and waits again if needed.

For example, in a background script where the person asked to merge on green:

```js
const pull = "acme/app#12";
const { state, checked, commit } = await tools.wait_for_pull({ pull });
if (state !== "open" || checked !== "passing") return { state, checked, commit };
const result = await tools.pulls__merge({ pull, commit });
if (result !== "Merged") return result;
say("Merged **acme/app#12**");
done({ wake: false });
```

The merge asks for the usual permissions. Giving it the commit prevents merging a later push.

## Secrets

A script gets the tool's answer, not the text that an agent would see. It can pick a password or a signing secret out of a page and pass it to `save_credential` without knowing a token format.

`script_calls` keeps the arguments and answers sealed with the server key, bound to the thread, script, call number and which of the two it is. `mcp_calls` seals the text for the call preview too. Replay gets the original values. The transaction that records the result deletes both sets of calls and the `scripts` row. The UI then reads the summaries in the thread item.

On startup `core:seal-calls` converts any plaintext left by nightlies before 0028. The argument and answer can come from different versions. Each sealed part wins independently, and an unanswered call stays unanswered. Core 0029 prevents the old plaintext writer from running alongside or coming back. The original columns stay for newer writers that still name them.

What leaves the script as text (including logs, errors, `emit`, `say` and call summaries) hides recognizable tokens, known secrets and what the script has handed to `save_credential`, even before approval. A direct tool answer hides known and recognizable secrets unless the person authorized a reveal. This is a safeguard against accidents: a script can transform a value, or emit an unrecognizable password before telling Loft it is a secret.

## Limits

|                              |                                                                  |
| ---------------------------- | ---------------------------------------------------------------- |
| Memory                       | 256 MB                                                           |
| Computing without a call     | one minute. Waiting has no limit                                 |
| Scripts in a thread at once  | 8. One that waits long gives up its thread and is replayed later |
| Commands of a thread at once | 16                                                               |
| Result                       | 40,000 characters                                                |

## Dependencies

`@earendil-works/pi-codemode` runs QuickJS. It offers no way to add to the sandbox, so `quickJsWorker.ts` wraps `QuickJS.create` first. For that, `quickjs-wasi` must have the version `pi-codemode` uses. `sandbox.test.ts` fails otherwise.
