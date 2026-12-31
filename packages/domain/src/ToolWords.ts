import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Category } from "./Category.ts";
import type { Line, OfTool, Saying } from "./Permission.ts";

/** What a person can say of tools: commands alone run in a sandbox. */
export const ToolWord = Schema.Literals(["allow", "ask", "always", "never"]);
export type ToolWord = typeof ToolWord.Type;

/** What a person says of one tool: that it is something else than who offers it says, and a word for it. */
const OneTool = Schema.Struct({
  category: Schema.optionalKey(Category),
  word: Schema.optionalKey(ToolWord),
});

/** What is said of the tools of a server or of a set of a plugin, wherever they are used. Policies are nearer. */
export const ToolWords = Schema.Struct({
  set: Schema.NonEmptyString,
  categories: Schema.Struct({
    read: Schema.optionalKey(ToolWord),
    write: Schema.optionalKey(ToolWord),
    dangerous: Schema.optionalKey(ToolWord),
  }),
  /** By their names in the set. */
  tools: Schema.Record(Schema.String, OneTool),
});
export type ToolWords = typeof ToolWords.Type;

const orNothing = <S extends Schema.Constraint>(schema: S) => Schema.optionalKey(Schema.NullOr(schema));
/** What is said from now on of a category, or of one tool; `null` for nothing more, and what is left out stays. */
export const SayOfTools = Schema.Struct({
  set: Schema.NonEmptyString,
  of: Schema.Union([
    Schema.TaggedStruct("Category", { category: Category, word: Schema.NullOr(ToolWord) }),
    Schema.TaggedStruct("Tool", {
      tool: Schema.NonEmptyString,
      category: orNothing(Category),
      word: orNothing(ToolWord),
    }),
  ]),
});
export type SayOfTools = typeof SayOfTools.Type;

const after = <A>(before: A | undefined, said: A | null | undefined): A | undefined =>
  said === undefined ? before : (said ?? undefined);

export const wordsAfter = (before: Omit<ToolWords, "set">, { of }: SayOfTools): Omit<ToolWords, "set"> => {
  if (of._tag === "Category") {
    const others = Struct.omit(before.categories, [of.category]);
    return { ...before, categories: of.word === null ? others : { ...others, [of.category]: of.word } };
  }
  const own = before.tools[of.tool];
  const [category, word] = [after(own?.category, of.category), after(own?.word, of.word)];
  const others = Struct.omit(before.tools, [of.tool]);
  return {
    ...before,
    tools:
      category === undefined && word === undefined
        ? others
        : {
            ...others,
            [of.tool]: { ...(category === undefined ? {} : { category }), ...(word === undefined ? {} : { word }) },
          },
  };
};

const partsOf = (tool: string): readonly [set: string, name: string] => {
  const at = tool.indexOf("/");
  return at === -1 ? [tool, ""] : [tool.slice(0, at), tool.slice(at + 1)];
};

/** The tool with the category that a person gave it, if one did. */
export const asSaid = (all: ReadonlyArray<ToolWords>, { tool, category, ...of }: OfTool): OfTool => {
  const [set, name] = partsOf(tool);
  return { ...of, tool, category: all.find((one) => one.set === set)?.tools[name]?.category ?? category };
};

/** What is said of a tool where its set is set up. */
export const saidWhereSetUp = (
  all: ReadonlyArray<ToolWords>,
  { tool }: Pick<OfTool, "tool">,
): ReadonlyArray<Saying> => {
  const [set] = partsOf(tool);
  return all
    .filter((one) => one.set === set)
    .map(({ categories, tools }) => ({
      by: { kind: "set", name: set },
      lines: [
        ...Category.literals.flatMap((category): ReadonlyArray<Line> => {
          const word = categories[category];
          return word === undefined ? [] : [{ thing: { _tag: "Set", set, category }, word }];
        }),
        ...Object.entries(tools).flatMap(([name, { word }]): ReadonlyArray<Line> =>
          word === undefined ? [] : [{ thing: { _tag: "Tool", tool: `${set}/${name}` }, word }],
        ),
      ],
    }));
};
