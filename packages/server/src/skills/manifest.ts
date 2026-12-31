import { withoutHidden } from "@loft/domain/hiddenText";
import { isSkillName, MANIFEST, MAX_COMPATIBILITY, MAX_DESCRIPTION } from "@loft/domain/Skill";
import type { WriteSkill } from "@loft/domain/Skill";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PlainText from "@loft/utils/PlainText";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Yaml from "effect/encoding/Yaml";

/** What a `SKILL.md` says of its skill, and what is wrong with it by https://agentskills.io/specification. */
interface Manifest {
  /** As it is written, so it may break the rules: whoever imports the skill gives it a name that does not. */
  readonly name: string;
  readonly description: string;
  readonly notes: ReadonlyArray<string>;
  readonly problems: ReadonlyArray<string>;
}

const FRONTMATTER = /^\uFEFF?---[ \t]*\r?\n(?<yaml>.*?)(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/s;
/** No more is looked through for its end. */
const LONGEST_FRONTMATTER = 64 * 1024;

const FIELDS = new Set(["name", "description", "license", "compatibility", "metadata", "allowed-tools"]);
const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown));
const isTexts = Schema.is(Schema.Record(Schema.String, Schema.String));

const broken = (problem: string): Manifest => ({ name: "", description: "", notes: [], problems: [problem] });

/** On one line and without what nobody sees: it goes into the prompt, and people read it in lists. */
const plain = (text: string) => Excerpt.line(withoutHidden(text.toWellFormed()));

const nameNote = (name: unknown, folder: string): ReadonlyArray<string> => {
  if (typeof name !== "string" || name === "") {
    return [`${MANIFEST} has no \`name\`. Choose one.`];
  }
  if (!isSkillName(name)) {
    return [`Its name “${plain(name)}” isn't valid. Use up to 64 lowercase letters, digits and single hyphens.`];
  }
  return folder === "" || folder === name ? [] : [`Its name is ${name}, but its folder is called ${plain(folder)}.`];
};

const isText = Schema.is(Schema.String.check(Schema.isPattern(/\S/)));

/** `folder` is the name of the folder it is in, if that has one. */
export function readManifest(bytes: Uint8Array, folder: string): Manifest {
  const text = PlainText.of(bytes);
  if (text === undefined) {
    return broken(`${MANIFEST} isn't UTF-8 text`);
  }
  const yaml = FRONTMATTER.exec(text.slice(0, LONGEST_FRONTMATTER))?.groups?.["yaml"];
  if (yaml === undefined) {
    return broken(`${MANIFEST} doesn't start with frontmatter between two lines of \`---\``);
  }
  const parsed = Yaml.parse(yaml);
  if (Result.isFailure(parsed)) {
    return broken(`The frontmatter of ${MANIFEST} isn't valid YAML: ${plain(parsed.failure.message)}`);
  }
  const fields = Option.getOrUndefined(decodeFields(parsed.success));
  if (fields === undefined) {
    return broken(`The frontmatter of ${MANIFEST} has no fields`);
  }
  const { name, description, license, compatibility, metadata, "allowed-tools": tools } = fields;
  const others = Object.keys(fields).filter((field) => !FIELDS.has(field));
  return {
    name: typeof name === "string" ? plain(name) : "",
    description: isText(description) ? plain(description) : "",
    problems: isText(description) ? [] : [`${MANIFEST} has no \`description\`, so agents wouldn't know what it is for`],
    // These break the rules too, but nothing here depends on them, and well-known skills do it.
    notes: [
      ...nameNote(name, folder),
      ...(isText(description) && description.length > MAX_DESCRIPTION
        ? [
            `Its description has ${description.length} characters, and the rules allow ${MAX_DESCRIPTION}. Agents may see only its beginning.`,
          ]
        : []),
      ...(license === undefined || typeof license === "string" ? [] : ["Its `license` should be a text"]),
      ...(metadata === undefined || isTexts(metadata) ? [] : ["Its `metadata` should be a map of texts"]),
      ...(compatibility === undefined
        ? []
        : isText(compatibility) && compatibility.length <= MAX_COMPATIBILITY
          ? [`It needs: ${plain(compatibility)}`]
          : [`Its \`compatibility\` should be a text of up to ${MAX_COMPATIBILITY} characters`]),
      ...(tools === undefined
        ? []
        : ["It asks to allow tools. Loft ignores that: your own rules decide what agents may do."]),
      ...(others.length === 0 ? [] : [`Loft doesn't know these frontmatter fields: ${others.map(plain).join(", ")}`]),
    ],
  };
}

/** The `SKILL.md` of a skill that is written here. */
export const writeManifest = ({ name, description, instructions }: WriteSkill): string =>
  `---\n${Result.getOrThrow(Yaml.stringify({ name, description }))}---\n\n${instructions.trim()}\n`;
