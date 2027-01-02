import * as Effect from "effect/Effect";
import * as ts from "typescript/ast";
import { createFileSystemLayer } from "typescript/fs";
import { API } from "typescript/sync";
import type { Program } from "typescript/sync";

import type { Spans } from "./handing.ts";
import { callsOf, editsOfMaker, lateCallsOf, makersIn } from "./makers.ts";
import { importing, planMembers, WAYS } from "./members.ts";
import type { Planned, Way } from "./members.ts";
import { edited, everyNode, isForTests } from "./source.ts";
import type { Left } from "./source.ts";

/** Files by their whole path, with what is to be in them. */
export type Texts = ReadonlyMap<string, string>;

export interface Converted {
  readonly texts: Texts;
  readonly left: ReadonlyArray<Left>;
}

/**
 * A project as the compiler sees it, with these texts in place of what is in the files. Each has a compiler of its own
 * and is closed before the next: together they take more memory than a sandbox has.
 */
const opened = Effect.fn("opened")(function* (config: string, texts: Texts) {
  const api = yield* Effect.acquireRelease(
    Effect.sync(() => new API()),
    (one) => Effect.sync(() => one.close()),
  );
  const snapshot = api.createSnapshot({ openProjects: [config], fileSystem: createFileSystemLayer([...texts]) });
  const [project] = snapshot.getProjects();
  return yield* project === undefined
    ? Effect.die(new Error(`There is no project ${config}`))
    : Effect.succeed(project);
});

const folderOf = (config: string): string => config.slice(0, config.lastIndexOf("/") + 1);

/** The projects in whose folders these files are, the innermost first. */
const projectsOf = (configs: ReadonlyArray<string>, files: Iterable<string>): ReadonlyArray<string> => {
  const all = [...files];
  return configs
    .filter((config) => all.some((file) => file.startsWith(folderOf(config))))
    .toSorted((one, other) => other.length - one.length);
};

/** Of these files, those that the project has itself, each once over all projects. */
const sourcesIn = (program: Program, files: Set<string>) =>
  [...files].flatMap((file) => {
    const source = program.getSourceFile(file);
    if (source === undefined) {
      return [];
    }
    files.delete(file);
    return [source];
  });

/** Makes functions of the makers in these files, and calls them in all files there are, `all`. */
export const convertMakers = Effect.fn("convertMakers")(function* (
  configs: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
  all: Texts,
  before: Texts,
) {
  const texts = new Map(before);
  const left: Array<Left> = [];
  const exported = new Set<string>();

  const own = new Set(files);
  for (const config of projectsOf(configs, files)) {
    yield* Effect.gen(function* () {
      const { program, checker } = yield* opened(config, texts);
      for (const source of sourcesIn(program, own)) {
        const found = isForTests(source.fileName) ? { makers: [], left: [] } : makersIn(source);
        left.push(...found.left);
        const called = found.makers.filter(({ isCalledNow }) => isCalledNow);
        const keyOf = ({ name }: { readonly name: string }) => `${source.fileName}#${name}`;
        for (const maker of called.filter(({ isExported }) => isExported)) {
          exported.add(keyOf(maker));
        }
        const late = lateCallsOf(checker, source);
        if (found.makers.length + late.length > 0) {
          texts.set(
            source.fileName,
            edited(source.text, [
              ...found.makers.flatMap((maker) => editsOfMaker(checker, source, maker)),
              ...callsOf(checker, source, new Set(called.map(keyOf))),
              ...late,
            ]),
          );
        }
      }
    }).pipe(Effect.scoped);
  }

  const words = [...exported].map((one) => one.slice(one.indexOf("#") + 1));
  const callers = new Set(
    [...all].flatMap(([file, text]) => (words.some((word) => text.includes(word)) ? [file] : [])),
  );
  const made = new Map(texts);
  for (const config of projectsOf(configs, callers)) {
    yield* Effect.gen(function* () {
      const { program, checker } = yield* opened(config, made);
      for (const source of sourcesIn(program, callers)) {
        // Where it is made, it is called already.
        const others = new Set([...exported].filter((one) => !one.startsWith(`${source.fileName}#`)));
        const calls = callsOf(checker, source, others);
        if (calls.length > 0) {
          texts.set(source.fileName, edited(source.text, calls));
        }
      }
    }).pipe(Effect.scoped);
  }
  return { texts, left } satisfies Converted;
});

/** The names of all that a place is in or speaks of, by which a wrong member is found. */
const namesAt = (source: ts.SourceFile, at: number): ReadonlyArray<string> => {
  const names: Array<string> = [];
  everyNode(source, (node) => {
    if (at < node.pos || at >= node.end) {
      return;
    }
    const name = ts.isPropertyAssignment(node)
      ? node.initializer
      : ts.isVariableDeclaration(node) || ts.isShorthandPropertyAssignment(node)
        ? node.name
        : undefined;
    if (name !== undefined && ts.isIdentifier(name)) {
      names.push(name.text);
    }
  });
  return names;
};

interface Wrong {
  readonly members: ReadonlySet<string>;
  /** What the compiler says first. */
  readonly said: string;
}

/** What does not hold any more in files that were fine before. */
const wrongIn = Effect.fn("wrongIn")(function* (
  config: string,
  texts: Texts,
  plans: ReadonlyMap<ts.SourceFile, Planned>,
) {
  const { program } = yield* opened(config, texts);
  return new Map(
    [...plans].flatMap(([{ fileName }, { made }]): ReadonlyArray<readonly [string, Wrong]> => {
      const [first, ...more] = [
        ...program.getSyntacticDiagnostics(fileName),
        ...program.getSemanticDiagnostics(fileName),
      ];
      const source = program.getSourceFile(fileName);
      if (first === undefined || source === undefined) {
        return [];
      }
      const members = [first, ...more].flatMap(({ pos }) =>
        namesAt(source, pos).flatMap((name) => made.get(name) ?? []),
      );
      return [[fileName, { members: new Set(members), said: first.text }]];
    }),
  );
}, Effect.scoped);

/** One round over the files of a project. A service within another one is for the next. */
const oneRound = Effect.fn("oneRound")(function* (
  config: string,
  files: ReadonlyArray<string>,
  texts: Texts,
  spans: Spans,
) {
  const { program, checker } = yield* opened(config, texts);
  const ways = new Map<string, Map<string, Way>>();
  const planOf = (source: ts.SourceFile) => planMembers(checker, source, ways.get(source.fileName) ?? new Map(), spans);

  const all = sourcesIn(program, new Set(files)).map((source) => [source, planOf(source)] as const);
  /** Those whose types nobody has looked at yet as they are to be now. */
  let plans = new Map(all.filter(([, { edits }]) => edits.length > 0));
  const made = new Map<string, string>();
  const left = new Map<string, ReadonlyArray<Left>>(all.map(([{ fileName }, plan]) => [fileName, plan.left]));

  // Each time around, a member is written in the next way, or its file is given up: so this ends.
  while (plans.size > 0) {
    for (const [source, { edits, wanted }] of plans) {
      made.set(source.fileName, edited(source.text, [...edits, ...importing(source, wanted)]));
    }

    const wrong = yield* wrongIn(config, new Map([...texts, ...made]), plans);
    const again = new Map<ts.SourceFile, Planned>();
    for (const source of plans.keys()) {
      const found = wrong.get(source.fileName);
      if (found === undefined) {
        continue;
      }
      const own = ways.get(source.fileName) ?? new Map<string, Way>();
      ways.set(source.fileName, own);
      let isStuck = true;
      for (const member of found.members) {
        const next = WAYS[WAYS.indexOf(own.get(member) ?? WAYS[0]) + 1];
        if (next !== undefined) {
          own.set(member, next);
          isStuck = false;
        }
      }
      if (isStuck) {
        made.delete(source.fileName);
        left.set(source.fileName, [
          {
            file: source.fileName,
            what: [...found.members].join(", "),
            why: `Its types do not hold then: ${found.said}`,
          },
        ]);
      } else {
        const plan = planOf(source);
        left.set(source.fileName, plan.left);
        if (plan.edits.length > 0) {
          again.set(source, plan);
        } else {
          made.delete(source.fileName);
        }
      }
    }
    plans = again;
  }
  return { texts: made, left };
}, Effect.scoped);

/** Takes the members out of the services in these files. */
export const convertMembers = Effect.fn("convertMembers")(function* (
  configs: ReadonlyArray<string>,
  files: ReadonlyArray<string>,
  before: Texts,
  spans: Spans,
) {
  const texts = new Map(before);
  const left = new Map<string, ReadonlyArray<Left>>();
  let rest: ReadonlyArray<string> = files;
  for (const config of projectsOf(configs, files)) {
    let round = rest.filter((file) => file.startsWith(folderOf(config)));
    rest = rest.filter((file) => !round.includes(file));
    while (round.length > 0) {
      const done = yield* oneRound(config, round, texts, spans);
      for (const [file, text] of done.texts) {
        texts.set(file, text);
      }
      for (const [file, some] of done.left) {
        const known = left.get(file) ?? [];
        left.set(file, [...known, ...some.filter(({ what }) => known.every((one) => one.what !== what))]);
      }
      // One that is not of this project may be of the one around it.
      rest = [...rest, ...round.filter((file) => !done.left.has(file))];
      round = [...done.texts.keys()];
    }
  }
  return { texts, left: [...left.values()].flat() } satisfies Converted;
});
