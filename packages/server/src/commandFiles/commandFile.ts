import { withoutHidden } from "@loft/domain/hiddenText";
import type { ProjectCommand } from "@loft/domain/ProjectCommand";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PlainText from "@loft/utils/PlainText";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

// Commands that a project has for other programs. How their texts are filled in is in `ProjectCommand.ts` of the domain.

export interface Kind {
  /** In a folder of the project. */
  readonly folder: string;
  /** Between the folders of one that is in others. */
  readonly between: string;
  /** Which number the first word behind it has. */
  readonly first: ProjectCommand["first"];
}
/** https://code.claude.com/docs/en/slash-commands */
const COLONS: Kind = { folder: ".claude/commands", between: ":", first: 0 };
/** https://opencode.ai/docs/commands */
const SLASHES: Kind = { folder: ".opencode/commands", between: "/", first: 1 };
export const KINDS: ReadonlyArray<Kind> = [COLONS, SLASHES, { ...SLASHES, folder: ".opencode/command" }];

const END = ".md";
const HEAD = /^\uFEFF?---[ \t]*\r?\n(?<yaml>.*?)(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/s;
const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
/** On one line and without what nobody sees, as people read it in a list. */
const plain = (text: string) => Excerpt.line(withoutHidden(text.toWellFormed()));
const textOf = (field: unknown): string => (typeof field === "string" ? plain(field) : "");

/** `path` is that below the folder. Nothing for one that cannot be read, or is not for people. */
export function readCommandFile(kind: Kind, path: string, bytes: Uint8Array): ProjectCommand | undefined {
  const all = PlainText.of(bytes);
  if (all === undefined || !path.endsWith(END)) {
    return undefined;
  }
  const head = HEAD.exec(all);
  const yaml = head?.groups?.["yaml"] ?? "";
  const parsed = Yaml.parse(yaml);
  const fields = Result.isSuccess(parsed) ? Option.getOrElse(decodeFields(parsed.success), () => ({})) : {};
  const { description, "argument-hint": hint, "user-invocable": isForPeople } = fields as Record<string, unknown>;
  const text = all.slice(head?.[0].length ?? 0).trim();
  const word = path.slice(0, -END.length).replaceAll("/", kind.between);
  return text === "" || isForPeople === false || /\s/.test(word)
    ? undefined
    : {
        word,
        about: textOf(description) || plain(text.split("\n", 1)[0] ?? ""),
        takes: textOf(hint),
        text,
        first: kind.first,
      };
}
