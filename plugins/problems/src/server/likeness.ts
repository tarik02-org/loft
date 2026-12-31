import * as Excerpt from "@loft/utils/Excerpt";

import type { Report } from "../Problem.ts";

// Which reports are of the same problem. No model is asked: the same error of the same tool, or of an environment, is the
// same problem for certain, and what only has words in common is shown to whoever reports it.

const QUOTED = [/```[^\n]*\n([\s\S]+?)```/g, /`([^`]+)`/g, /"([^"]+)"/g, /“([^”]+)”/g, /«([^»]+)»/g];
const WORD = /[\p{L}\p{N}_]+/gu;
const FEWEST_WORDS = 3;
const wordsIn = (text: string): ReadonlyArray<string> => text.match(WORD) ?? [];

/** The longest words that a text quotes, which are the error. */
export const errorIn = (text: string): string | undefined =>
  QUOTED.flatMap((shape) => [...text.matchAll(shape)].map(([, words = ""]) => words.trim()))
    .filter((words) => wordsIn(words).length >= FEWEST_WORDS)
    .toSorted((one, other) => other.length - one.length)[0];

/** What is another one each time that the same happens. */
const VARYING: ReadonlyArray<RegExp> = [
  /\b[a-z][a-z\d+.-]*:\/\/\S+/gi,
  /\b(?=[\da-f-]*\d)[\da-f]{7,}(?:-[\da-f]+)*\b/gi,
  /(?:~|\.{1,2})?(?:\/[\w@.+-]+){2,}\/?/g,
  /\d+(?:[.,:]\d+)*/g,
];

/** Stands for an environment: the same fault reaches one after another. */
const ENVIRONMENT = "<environment>";
/** As `EnvironmentUnavailable` says it. An agent may tell of one that its thread no longer has. */
const UNAVAILABLE = /(?<=\bEnvironment )\S+(?= is unavailable)/gi;
const literally = (text: string) => text.replaceAll(/[\\^$.*+?()[\]{}|]/g, String.raw`\$&`);
const withoutNames = (text: string, environments: ReadonlyArray<string>): string =>
  environments
    .toSorted((one, other) => other.length - one.length)
    .reduce(
      (left, name) => left.replaceAll(new RegExp(`(?<![\\w-])${literally(name)}(?![\\w-])`, "gi"), ENVIRONMENT),
      text.replaceAll(UNAVAILABLE, ENVIRONMENT),
    );

/** The tool and its error, by which `isSameError` compares two reports; nothing for one that says too little. */
export const signatureOf = ({ tool, happened, environments }: Pick<Report, "tool" | "happened" | "environments">) => {
  const error = VARYING.reduce(
    (text, shape) => text.replaceAll(shape, "#"),
    withoutNames(errorIn(happened) ?? happened, environments),
  );
  const said = Excerpt.line(error)
    .toLowerCase()
    .replace(/[\s.!…]+$/, "");
  return wordsIn(said).length < FEWEST_WORDS ? null : `${tool ?? ""}\n${said}`;
};

/** Agents name several tools at once, and put words behind one. */
const isSameTool = (one: string, other: string): boolean => {
  const [mine, others] = [one, other].map((tools) => tools.split(",").map((tool) => `${tool.trim()} `));
  return mine?.some((tool) => others?.some((its) => tool.startsWith(its) || its.startsWith(tool))) === true;
};

/** With fewer words than these, the same words may be in any error. */
const FEWEST_OF_ANY = 6;

/** Whether two reports are of the same problem for certain. */
export const isSameError = (one: string | null, other: string | null): boolean => {
  if (one === null || other === null || one === other) {
    return one !== null && one === other;
  }
  const [[tool = "", error = ""], [otherTool = "", otherError = ""]] = [one.split("\n"), other.split("\n")];
  // What is wrong with an environment is so for every tool that works there.
  const isOfAnyTool = error.includes(ENVIRONMENT) && wordsIn(error).length >= FEWEST_OF_ANY;
  if (error === otherError && (isOfAnyTool || isSameTool(tool, otherTool))) {
    return true;
  }
  // An agent may quote only a part of an error.
  const [part = "", whole = ""] = [error, otherError].toSorted((a, b) => a.length - b.length);
  return tool !== "" && isSameTool(tool, otherTool) && wordsIn(part).length >= FEWEST_OF_ANY && whole.includes(part);
};

const COMMON = new Set(
  "about after again all also and any are because been before but can cannot could did does done for from had has have how into its more not now one only other out over said should some than that the their them then there they this too was were what when where which while who will with without would you".split(
    " ",
  ),
);
/** So much of a word is compared, that `environment` and `environments` are the same. */
const STEM = 5;
const stemsOf = (text: string): ReadonlySet<string> =>
  new Set(
    wordsIn(text.toLowerCase())
      .flatMap((word) => word.split("_"))
      .filter((word) => word.length > 2 && !COMMON.has(word) && /\p{L}/u.test(word))
      .map((word) => word.slice(0, STEM)),
  );

const LIKELY = 0.34;
const MOST_LIKELY = 3;

/** Those that may be the same, the likeliest first. A word counts the more, the fewer of them have it. */
export const likelyAmong = <One>(
  text: string,
  all: ReadonlyArray<One>,
  textOf: (one: One) => string,
): ReadonlyArray<One> => {
  const mine = stemsOf(text);
  const others = all.map((one) => ({ one, stems: stemsOf(textOf(one)) }));
  const weightOf = (stem: string) =>
    Math.log(1 + (others.length + 1) / (1 + others.filter(({ stems }) => stems.has(stem)).length));
  const weigh = (stems: Iterable<string>) => [...stems].reduce((sum, stem) => sum + weightOf(stem), 0);
  return others
    .map(({ one, stems }) => {
      const least = Math.min(weigh(mine), weigh(stems));
      return { one, likeness: least === 0 ? 0 : weigh([...mine].filter((stem) => stems.has(stem))) / least };
    })
    .filter(({ likeness }) => likeness >= LIKELY)
    .toSorted((one, other) => other.likeness - one.likeness)
    .slice(0, MOST_LIKELY)
    .map(({ one }) => one);
};
