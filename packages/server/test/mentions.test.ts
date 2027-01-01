// @module-tag database
import { ModelId } from "@loft/domain/Model";
import type * as Environment from "@loft/domain/Environment";
import { fileId } from "@loft/domain/FilePlace";
import type { FilePlace } from "@loft/domain/FilePlace";
import { renderMention } from "@loft/domain/Mention";
import type { Mention } from "@loft/domain/Mention";
import { fragmentId } from "@loft/domain/Reference";
import * as Effect from "effect/Effect";
import { expect, layer } from "@effect/vitest";

import { sendMessage } from "../src/actions/sendMessage.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Projects } from "../src/projects/Projects.ts";
import { attach, environment, removeProject, say, settled, thread, zone } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";
import { ofOwn, projectSays } from "./support/policies.ts";
import { call, linesIn, PIXEL, resultOf } from "./support/plain.ts";
import { projectIn } from "./support/threads.ts";

const mentionOf = ({ id, name }: Environment.Environment): Mention => ({ kind: "environment", id, label: name });
const read = (mention: Mention) => call("read_mention", { link: renderMention(mention) });

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("attaches an environment that a message mentions, for its thread", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const created = yield* (yield* Threads).start("user", {
        place: { parentId: null, environmentIds: [], zoneId },
        model: ModelId.make("demo/echo"),
        effort: null,
        message: { text: `- Check **the disk** of ${renderMention(mentionOf(env))}\n- and tell`, attachmentIds: [] },
      });
      const project = yield* (yield* Projects).get(created.projectId);
      const title = created.title.replace(env.name, "it");
      const { environments } = yield* (yield* Projects).equipped(created.projectId, created.id);
      const attached = environments.some(({ id }) => id === env.id);
      const shared = project.environmentIds;
      const result = resultOf(yield* say(created.id, "$ echo works"));
      expect({ title, attached, shared }).toEqual({
        title: "Check the disk of @it",
        attached: true,
        shared: [],
      });
      expect(result).toMatchObject({ isError: false, text: "works" });
    }),
  );

  it.effect("attaches an environment that is mentioned in what is said of a citation", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const { id, projectId } = yield* thread([], null, zoneId);
      yield* say(id, "Which one?");
      const place = fragmentId({ threadId: id, position: 1, path: "/text", start: 0, end: 5 });
      const comment = `this one: ${renderMention(mentionOf(env))}`;
      yield* say(id, renderMention({ kind: "message", id: place, label: "Which", comment }));
      const { environments } = yield* (yield* Projects).equipped(projectId, id);
      expect(environments.map((one) => one.id)).toContain(env.id);
    }),
  );
  it.effect("says where a file is that came with a message, and nothing of one that is out of reach", () =>
    Effect.gen(function* () {
      const { id } = yield* thread();
      const mine = yield* attach("shot.png", PIXEL, "image/png");
      const nobodys = yield* attach("other.png", PIXEL, "image/png");
      yield* sendMessage(id, { text: "Look", attachmentIds: [mine.id] });
      yield* settled(id, 0);
      const of = (file: typeof mine) => read({ kind: "attachment", id: file.id, label: file.name });
      const found = resultOf(yield* say(id, of(mine)));
      const gone = resultOf(yield* say(id, of(nobodys)));
      expect(found?.text).toContain("# File: /attachments/shot.png");
      expect(gone).toMatchObject({ isError: true });
    }),
  );

  it.effect("reads threads and terminals that a message mentions", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const other = yield* thread([env]);
      yield* say(other.id, "the password is on the fridge");
      const terminals = yield* Terminals;
      const shell = yield* terminals.open(other.projectId, env);
      yield* terminals.write(shell.id, { _tag: "Input", data: `echo from-the-shell; echo > ${env.cwd}/log\r` });
      yield* linesIn(`${env.cwd}/log`, 1);
      const { id } = yield* thread([], other.projectId);
      const conversation = resultOf(yield* say(id, read({ kind: "thread", id: other.id, label: "other" })));
      const output = resultOf(yield* say(id, read({ kind: "terminal", id: shell.id, label: "shell" })));
      expect(conversation).toMatchObject({ isError: false });
      expect(conversation?.text).toContain("the password is on the fridge");
      expect(output?.text).toContain("from-the-shell");
    }),
  );

  it.effect("keeps what is in another zone from messages and agents", () =>
    Effect.gen(function* () {
      const threads = yield* Threads;
      const secret = yield* thread([yield* environment((yield* zone).id)]);
      yield* say(secret.id, "for this zone only");
      const mention: Mention = { kind: "thread", id: secret.id, label: "secret" };

      const mine = yield* thread([yield* environment((yield* zone).id)]);
      const refused = yield* Effect.flip(threads.enqueue(mine.id, { source: "user", text: renderMention(mention) }));
      // The demo model calls the tool although the link was never sent as a mention.
      const answer = resultOf(yield* say(mine.id, call("read_mention", { link: `loft:thread/${secret.id}` })));

      expect(refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "OutsideZone" } });
      expect(answer).toMatchObject({ isError: true });
      expect(answer?.text).not.toContain("for this zone only");
    }),
  );

  it.effect("tells where a folder is that a message mentions, and the names of what is at its top", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      yield* say(id, call("write", { path: "/workspace/notes/plan.md", content: "a secret plan", at: "workspace" }));
      yield* say(id, call("write", { path: "/workspace/notes/old/first.md", content: "older", at: "workspace" }));
      yield* say(
        id,
        call("bash", {
          cwd: env.cwd,
          command: "git init -q -b main app && mkdir -p app/src/parts && echo x > app/src/a.ts",
        }),
      );
      const app = yield* (yield* Folders).add(projectId, { environmentId: env.id, path: `${env.cwd}/app` }, "person");
      const look = (place: FilePlace | null, path: string) =>
        Effect.map(
          say(id, read({ kind: "file", id: fileId(projectId, { place, path }), label: "a folder" })),
          (turn) => resultOf(turn)?.text ?? "",
        );
      const place: FilePlace = { _tag: "Repository", repositoryId: app.id };
      const seen = {
        name: env.name,
        kept: yield* look(null, "/workspace/notes/"),
        there: yield* look(place, "src/"),
        whole: yield* look(place, ""),
        gone: yield* look(place, "elsewhere/"),
      };
      expect(seen.kept).toContain("# Folder: /workspace/notes\n");
      expect(seen.kept).toContain("In it:\nold/\nplan.md");
      expect(seen.kept).not.toContain("first.md");
      expect(seen.kept).not.toContain("a secret plan");
      expect(seen.there).toContain("/app/src\n");
      expect(seen.there).toContain(seen.name);
      expect(seen.there).toContain("In it:");
      expect(seen.there.split("\n")).toEqual(expect.arrayContaining(["parts/", "a.ts"]));
      expect(seen.whole).toContain("/app\n");
      expect(seen.whole.split("\n")).toContain("src/");
      expect(seen.gone).toContain("It could not be looked into");
    }),
  );

  it.effect("tells of a project's instructions, and that something is gone", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const project = yield* projectIn(zoneId, { name: "shop", settings: { instructions: "Use pnpm." } });
      const { id } = yield* thread([], project.id);
      const mention: Mention = { kind: "project", id: project.id, label: "shop" };
      const about = resultOf(yield* say(id, read(mention)));
      yield* removeProject(project.id, "keep");
      const gone = resultOf(yield* say(id, read(mention)));
      expect(about?.text).toContain("Use pnpm.");
      expect(gone).toMatchObject({ isError: true });
    }),
  );

  it.effect("tells of the files of a project, within its zone", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const worker = yield* thread([env]);
      yield* say(worker.id, call("write", { at: "workspace", path: "/workspace/plan.md", content: "secret plan" }));
      const files: Mention = { kind: "files", id: worker.projectId, label: "files" };
      const beside = yield* thread([env]);
      yield* projectSays(beside.projectId, ofOwn("thread.read", "allow"));
      const stranger = yield* thread([yield* environment((yield* zone).id)]);
      const seen = {
        files: resultOf(yield* say(beside.id, read(files))),
        refused: resultOf(yield* say(stranger.id, call("read_mention", { link: `loft:files/${worker.projectId}` }))),
      };
      expect(seen.files?.text).toContain("/workspace/plan.md (11 bytes)");
      expect(seen.files?.text).not.toContain("secret plan");
      expect(seen.refused).toMatchObject({ isError: true });
      expect(seen.refused?.text).not.toContain("plan.md");
    }),
  );

  it.effect("tells where a file is that a message mentions, and nothing of what is in it", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      yield* say(id, call("write", { path: "plan.md", content: "a secret plan", at: "workspace" }));
      const beside = yield* thread([env]);
      yield* projectSays(beside.projectId, ofOwn("thread.read", "allow"));
      const kept = fileId(projectId, { place: null, path: "/workspace/plan.md" });
      const inHome = fileId(projectId, {
        place: { _tag: "Environment", environmentId: env.id },
        path: "notes/plan.md",
      });
      const elsewhere = yield* thread([yield* environment((yield* zone).id)]);
      const look = (from: typeof id, of: string) =>
        Effect.map(say(from, read({ kind: "file", id: of, label: "plan.md" })), resultOf);
      const seen = {
        name: env.name,
        own: yield* look(id, kept),
        there: yield* look(id, inHome),
        fromBeside: yield* look(beside.id, kept),
        refused: yield* Effect.flip(
          (yield* Threads).enqueue(elsewhere.id, {
            source: "user",
            text: renderMention({ kind: "file", id: kept, label: "plan.md" }),
          }),
        ),
      };
      expect(seen.own?.text).toContain("/workspace/plan.md");
      expect(seen.there?.text).toContain("~/notes/plan.md");
      expect(seen.there?.text).toContain(seen.name);
      expect(seen.fromBeside?.text).toContain("another conversation");
      for (const { text } of [seen.own, seen.there, seen.fromBeside].flatMap((one) => one ?? [])) {
        expect(text).not.toContain("a secret plan");
      }
      expect(seen.refused).toMatchObject({ _tag: "Rejected", reason: { _tag: "OutsideZone" } });
    }),
  );
});
