import type { PluginAction } from "@loft/domain/Access";
import { refOf } from "@loft/domain/Equipment";
import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Equipment } from "@loft/plugin/server/Equipment";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import type { Intent } from "@loft/plugin/server/PluginTool";
import { ProjectFiles } from "@loft/plugin/server/ProjectFiles";
import { Tools } from "@loft/plugin/server/Tools";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Excerpt from "@loft/utils/Excerpt";
import * as FileSize from "@loft/utils/FileSize";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import type { Host, HostProblem, HostUntrusted } from "../Host.ts";
import { PLUGIN } from "../topics.ts";
import { Connections } from "./Connections.ts";
import { HostFiles } from "./HostFiles.ts";
import { Hosts } from "./Hosts.ts";
import { execute } from "./NodeSsh.ts";

const DEFAULT_SECONDS = 120;
const MOST_SECONDS = 600;
/** Of what a command prints, so much is kept while it runs. The agent gets less of it. */
const KEPT = 200_000;
/** Of a file, in one answer. */
const MOST_LINES = 2000;
const MOST_SIGNS = 48_000;

const action = (name: string, does: string) => PluginTool.makeAction({ plugin: PLUGIN, name, does });
const RUN = action("run", "run a command on *");
const READ = action("read", "read files of *");
const WRITE = action("write", "change files on *");
const UPLOAD = action("upload", "copy a file to *");
const DOWNLOAD = action("download", "copy a file from *");

const HOST = Schema.String.annotate({ description: "By its name, as `ssh__hosts` has it." });
const PATH = Schema.NonEmptyString.annotate({
  description: "On the host. Without a `/` before it, from the home folder.",
});
const AT = Schema.optionalKey(
  Schema.String.annotate({ description: "An environment, or `workspace`. Without it, where your commands run." }),
);
const END = "One that ends with `/` is the folder to put it in.";

const Listed = Schema.Struct({
  hosts: Schema.Array(
    Schema.Struct({ host: Schema.String, group: Schema.optionalKey(Schema.String), about: Schema.String }),
  ),
});
const Ran = Schema.Struct({ exitCode: Schema.NullOr(Schema.Int), output: Schema.String });

/** Where a copy of a file goes, if only its folder was said. */
const inFolder = (to: string, from: string) => (to.endsWith("/") ? `${to}${PosixPath.name(from)}` : to);

/** Says what a host or a person says, and has the person look at a key that nobody has trusted. */
const failing =
  ({ name }: Host) =>
  <A, R>(effect: Effect.Effect<A, Tool.ToolFailure | HostProblem | HostUntrusted, R>) =>
    Effect.catchTag(effect, ["HostProblem", "HostUntrusted"], (problem) =>
      Effect.fail(
        problem._tag === "HostProblem"
          ? Tool.failed(problem.message)
          : new Tool.ToolFailure({
              message: `${problem.message}. The person is asked to look at it: do something else meanwhile, or say that you wait for it.`,
              untrusted: refOf(PLUGIN, name),
            }),
      ),
    );

/** What agents do on hosts. Where nobody says otherwise, the person is asked before all that may change something. */
export const tools = Tools.addMade(
  Effect.gen(function* () {
    const connections = yield* Connections;
    const equipment = yield* Equipment;
    const files = yield* HostFiles;
    const hosts = yield* Hosts;
    const project = yield* ProjectFiles;
    const random = yield* SecureRandom.SecureRandom;

    const here = Effect.gen(function* () {
      const { projectId, threadId } = yield* Caller;
      const rows = new Set((yield* equipment.here(projectId, threadId)).map(({ row }) => row));
      return (yield* hosts.list).filter(({ id }) => rows.has(id));
    });
    const meant = Effect.fnUntraced(function* (name: string) {
      const all = yield* here;
      return (
        all.find((host) => host.name === name) ??
        (yield* Tool.failed(`There is no host ${name} here. There are: ${all.map((host) => host.name).join(", ")}`))
      );
    });
    /** What a call is about, for the person. Nobody is asked about a host that cannot be reached for want of trust. */
    const about = Effect.fnUntraced(function* (name: string, detail: string) {
      const host = yield* meant(name);
      yield* failing(host)(hosts.mustBeTrusted(host.id));
      return [{ target: host.name, group: host.group ?? undefined, detail }] satisfies ReadonlyArray<Intent>;
    });
    const asking = <Input extends { readonly host: string }>(of: PluginAction, detail: (input: Input) => string) => ({
      action: of,
      areInstances: true as const,
      of: (input: Input) => about(input.host, detail(input)),
    });

    /** The full path of one that an agent wrote. */
    const pathOn = Effect.fnUntraced(function* (host: Host, path: string) {
      return path.startsWith("/")
        ? PosixPath.normalize(path)
        : PosixPath.normalize(path.replace(/^~(?:\/|$)/, ""), yield* files.home(host.id));
    });

    const list = PluginTool.make({
      name: "hosts",
      category: "read",
      description: "The hosts that you can work on, and what each is for.",
      input: Schema.Struct({}),
      output: Listed,
      run: () =>
        Effect.map(here, (all) => ({
          value: {
            hosts: all.map(({ name, group, about: purpose }) => ({
              host: name,
              ...(group === null ? {} : { group }),
              about: purpose,
            })),
          },
        })),
    });

    const run = PluginTool.make({
      name: "run",
      category: "dangerous",
      description:
        "Runs a command on a host, in the home folder of the user there. It has no terminal and nobody who types. Answers what it printed and its exit code.",
      input: Schema.Struct({
        host: HOST,
        command: Schema.NonEmptyString,
        seconds: Schema.optionalKey(
          Schema.Int.annotate({ description: `How long to wait for it: ${DEFAULT_SECONDS}, at most ${MOST_SECONDS}.` }),
        ),
      }),
      output: Ran,
      leavable: true,
      asks: {
        ...asking(RUN, ({ command }: { readonly host: string; readonly command: string }) => command),
        mayBeForOthers: true,
      },
      run: ({ host: name, command, seconds = DEFAULT_SECONDS }, call) =>
        Effect.gen(function* () {
          const host = yield* meant(name);
          const { client } = yield* connections.to(host.id).pipe(failing(host));
          let printed = "";
          let length = 0;
          const print = (text: string) => {
            printed = Excerpt.clipEnd(printed + text, KEPT);
            length += text.length;
            call.output(text);
          };
          const [stdout, stderr] = [TerminalText.make(), TerminalText.make()];
          const patience = Math.min(MOST_SECONDS, Math.max(1, seconds));
          const ended = yield* execute(client, host.name, command, {
            stdout: (bytes) => {
              print(stdout.push(bytes));
            },
            stderr: (bytes) => {
              print(stderr.push(bytes));
            },
          }).pipe(failing(host), Effect.timeoutOption(Duration.seconds(patience)));
          print(stdout.end());
          print(stderr.end());
          const output = TerminalText.tail(printed, "Have long output written to a file", { of: length }).trimEnd();
          if (Option.isNone(ended)) {
            return yield* Tool.failed(
              `${output}\n[It has not ended within ${Plural.count(patience, "second")}, and may still run on ${host.name}]`.trimStart(),
            );
          }
          const { exitCode } = ended.value;
          const how = exitCode === null ? "[It was killed]" : exitCode === 0 ? "" : `[Exit code ${exitCode}]`;
          return {
            value: { exitCode, output },
            text: [output, how].filter((part) => part !== "").join("\n") || "[It printed nothing]",
            ...(exitCode === null ? {} : { exitCode }),
          };
        }).pipe(Effect.scoped),
    });

    const read = PluginTool.make({
      name: "read",
      category: "read",
      description: "Reads a text file of a host, or what is in a folder.",
      input: Schema.Struct({
        host: HOST,
        path: PATH,
        from: Schema.optionalKey(Schema.Int.annotate({ description: "The line to begin with, from 1 on." })),
      }),
      asks: asking(READ, ({ path }: { readonly host: string; readonly path: string }) => path),
      run: Effect.fnUntraced(function* ({ host: name, path: wanted, from = 1 }) {
        const host = yield* meant(name);
        const path = yield* pathOn(host, wanted).pipe(failing(host));
        const file = yield* files.read(host.id, path).pipe(failing(host));
        if (file._tag === "Gone") {
          return yield* Tool.failed(`There is no ${path} on ${host.name}`);
        }
        if (file._tag === "Text") {
          return linesFrom(file.text, Math.max(1, from));
        }
        if (file.why !== "folder") {
          return yield* Tool.failed(
            `${path} is ${file.why === "large" ? `too large to read (${FileSize.say(file.size)})` : "no text"}. Look at parts of it with \`ssh__run\`, or copy it with \`ssh__download\`.`,
          );
        }
        const { entries, isCut } = yield* files.folder(host.id, path).pipe(failing(host));
        const shown = entries.map((entry) =>
          entry.kind === "directory" ? `${entry.name}/` : `${entry.name} (${FileSize.say(entry.size)})`,
        );
        return [...shown, ...(isCut ? ["[There are more]"] : [])].join("\n") || "[It is empty]";
      }),
    });

    const write = PluginTool.make({
      name: "write",
      category: "dangerous",
      description: "Writes a text file on a host, a new one or over the one that is there.",
      input: Schema.Struct({ host: HOST, path: PATH, content: Schema.String }),
      asks: asking(
        WRITE,
        ({ path, content }: { readonly host: string; readonly path: string; readonly content: string }) =>
          `${path}\n\n${content}`,
      ),
      run: Effect.fnUntraced(function* ({ host: name, path: wanted, content }) {
        const host = yield* meant(name);
        const path = yield* pathOn(host, wanted).pipe(failing(host));
        const bytes = Stream.make(new TextEncoder().encode(content));
        yield* files.write(host.id, path, 0, bytes, () => undefined).pipe(failing(host));
        return `Wrote ${path} on ${host.name}`;
      }),
    });

    const upload = PluginTool.make({
      name: "upload",
      category: "dangerous",
      description:
        "Copies a file from an environment or `workspace` to a host, a new one or over the one that is there. Pack a folder with `tar` first.",
      input: Schema.Struct({
        host: HOST,
        at: AT,
        from: Schema.NonEmptyString,
        path: PATH.annotate({ description: `On the host. ${END}` }),
      }),
      leavable: true,
      // The same bytes at the same place.
      mayRepeat: true,
      asks: asking(
        UPLOAD,
        ({
          at,
          from,
          path,
        }: {
          readonly host: string;
          readonly at?: string;
          readonly from: string;
          readonly path: string;
        }) => `${at === undefined ? "" : `${at}: `}${from} → ${inFolder(path, from)}`,
      ),
      run: ({ host: name, at, from, path: wanted }, { callId }) =>
        Effect.gen(function* () {
          const host = yield* meant(name);
          const source = yield* project.take({ at, path: from }, callId);
          const path = yield* pathOn(host, inFolder(wanted, from)).pipe(failing(host));
          const mark = (yield* random.uuidV4()).slice(0, 8);
          const part = `${PosixPath.parent(path).replace(/\/$/, "")}/.${PosixPath.name(path)}.${mark}.part`;
          yield* files
            .write(host.id, part, 0, ByteSource.content(source), () => undefined)
            .pipe(
              Effect.andThen(files.replace(host.id, part, path)),
              Effect.onError(() => Effect.ignore(files.remove(host.id, part))),
              failing(host),
            );
          return `Copied ${FileSize.say(source.size)} to ${path} on ${host.name}`;
        }).pipe(Effect.scoped),
    });

    const download = PluginTool.make({
      name: "download",
      category: "read",
      description: "Copies a file from a host to an environment or `workspace`. Pack a folder with `tar` first.",
      input: Schema.Struct({
        host: HOST,
        path: PATH,
        at: AT,
        to: Schema.NonEmptyString.annotate({ description: END }),
      }),
      leavable: true,
      asks: asking(DOWNLOAD, ({ path }: { readonly host: string; readonly path: string }) => path),
      run: ({ host: name, path: wanted, at, to }, { callId }) =>
        Effect.gen(function* () {
          const host = yield* meant(name);
          const path = yield* pathOn(host, wanted).pipe(failing(host));
          const { source } = yield* files.open(host.id, path).pipe(failing(host));
          const target = inFolder(to, path);
          yield* project.put(
            { at, path: target },
            {
              size: source.size,
              read: (offset, length) => Stream.mapError(source.read(offset, length), Tool.toFailure),
            },
            callId,
          );
          return `Copied ${FileSize.say(source.size)} to ${target}`;
        }).pipe(Effect.scoped),
    });

    return {
      instructions:
        "Hosts are servers that the person looks after, such as production, and none of your environments: work there only for what they asked. `ssh__hosts` names them.",
      tools: [list, run, read, write, upload, download],
    };
  }),
);

/** Lines of a text, as many as one answer has room for, and where to go on. */
function linesFrom(text: string, from: number): string {
  const lines = text.split("\n");
  if (from > lines.length) {
    return `[It has ${lines.length} lines]`;
  }
  const shown: Array<string> = [];
  let signs = 0;
  for (const line of lines.slice(from - 1, from - 1 + MOST_LINES)) {
    signs += line.length + 1;
    if (signs > MOST_SIGNS && shown.length > 0) {
      break;
    }
    shown.push(Excerpt.counted(line, MOST_SIGNS));
  }
  const next = from + shown.length;
  return [
    shown.join("\n"),
    ...(next > lines.length ? [] : [`[Lines ${from} to ${next - 1} of ${lines.length}. Go on with \`from\`: ${next}]`]),
  ].join("\n");
}
