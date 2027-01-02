import * as PercentCode from "@loft/utils/PercentCode";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isInstanceRef } from "./Equipment.ts";
import { parseFileId } from "./FilePlace.ts";
import { PluginId } from "./Plugin.ts";
import { parseFragmentId, parseMessagePlace } from "./Reference.ts";
import { parseSettingsId } from "./settingsLinks.ts";

export const MentionKind = Schema.Literals([
  "thread",
  "environment",
  "project",
  "terminal",
  "skill",
  /** The files of a project, by its ID. */
  "files",
  /** One file or folder that a project works on, by the ID that `fileId` gives it. */
  "file",
  /** An MCP server, or something of a plugin that threads work with, by its ref. */
  "equipment",
  /** A message, or words in one: a place in a thread, by the ID that `fragmentId` gives it. */
  "message",
  /** A file that the message itself has, by its ID. While it is written, by the `key` of the file in its draft. */
  "attachment",
  /** What was captured for the message itself, by its ID there. */
  "capture",
  /** A page of the settings or a row there, by the ID that `settingsId` gives it. */
  "settings",
]);
export type MentionKind = typeof MentionKind.Type;
const isMentionKind = Schema.is(MentionKind);
const isPluginId = Schema.is(PluginId);

/** Something that a plugin knows, such as a pull request. */
export interface PluginTarget {
  readonly plugin: PluginId;
  /** As the plugin calls such things: `pull`. */
  readonly kind: string;
  /** Any text, by which the plugin finds it again. */
  readonly id: string;
}
interface OwnTarget {
  readonly plugin?: undefined;
  readonly kind: MentionKind;
  readonly id: string;
  /**
   * Of a message that is cited: what the person says of the words there, which may be nothing. One that is only spoken of,
   * as in "see this", has none.
   */
  readonly comment?: string;
}
/** What a link of Loft points to. */
export type MentionTarget = OwnTarget | PluginTarget;

/**
 * Something of Loft that a message speaks of. In its text it is a link, `[@Fix login](loft:thread/<id>)`, or
 * `[@Fix login](loft:<plugin>/<kind>/<id>)` for what a plugin has. Equipment has its ref for an ID,
 * `[@work](loft:equipment/aperture/work)`, and a message is `[@its words](loft:message/<thread>/42/text/0-18)`. With
 * `?comment=` behind it, it is a citation, which `citedBelow` tells from the text. A skill is called by its name, `[$forms](loft:skill/forms)`,
 * and one of an MCP server with that before it, `[$office/forms](loft:skill/office/forms)`. What came with the message
 * itself is `[@shot.png](loft:attachment/<id>)`, at the place in the text where it was put in.
 */
export type Mention = MentionTarget & { readonly label: string };

const LINK = /\[[@$](?<label>(?:\\.|[^\]\\])*)\]\((?<href>loft:[^)\s]+)\)/g;
const OWN = /^loft:(?<kind>[a-z]+)\/(?<id>[\w-]+)$/;
const OF_SERVER_SKILL = /^loft:skill\/(?<id>[a-z0-9][a-z0-9-]{0,30}\/[a-z0-9-]+)$/;
const OF_EQUIPMENT = /^loft:equipment\/(?<ref>[^/\s()<>]+\/[^/\s()<>]+)$/;
const OF_MESSAGE = /^loft:message\/(?<place>[^\s()<>?]+)(?:\?comment=(?<comment>[^\s()<>]*))?$/;
const OF_FILE = /^loft:file\/(?<file>[^\s()<>]+)$/;
const OF_SETTINGS = /^loft:settings\/(?<setting>[^\s()<>]+)$/;
const OF_PLUGIN = /^loft:(?<plugin>[^/]+)\/(?<kind>[a-z][a-z0-9-]*)\/(?<id>[^\s()<>]+)$/;

/** On one line, and shown sign by sign: a title may have code in it, or a `_` that is none of Markdown's. */
export const escaped = (label: string) => label.replace(/\s+/g, " ").replace(/[[\]\\`*_~<&]/g, String.raw`\$&`);
const unescaped = (label: string) => label.replace(/\\(.)/g, "$1");

/** Without what would end a link in Markdown. Slashes stay, as they make an ID readable. */
const encodedId = (id: string) => PercentCode.encodeStrict(id).replaceAll("%2F", "/");
const decodedId = (id: string): string | undefined => Option.getOrUndefined(PercentCode.decode(id));

const messageHref = (id: string, comment: string | undefined) =>
  `loft:message/${encodedId(id)}${comment === undefined ? "" : UrlPath.make`?comment=${UrlPath.raw(encodedId(comment))}`}`;

const hrefId = ({ kind, id }: OwnTarget): string =>
  kind === "file" ? encodedId(id) : kind === "settings" ? encodedId(id).replaceAll("%3A", ":") : id;

export const mentionHref = (target: MentionTarget): string =>
  target.plugin === undefined
    ? target.kind === "message"
      ? messageHref(target.id, target.comment)
      : `loft:${target.kind}/${hrefId(target)}`
    : `loft:${target.plugin}/${target.kind}/${encodedId(target.id)}`;

/**
 * What a person types to speak of something, or to call a skill: `$`, or `/` by its name alone. `#` is one only where a
 * plugin offers for it, and what is chosen for it is a mention as any other.
 */
export const SIGNS = ["@", "#", "$", "/"] as const;
export type Sign = (typeof SIGNS)[number];
export const isSkill = ({ plugin, kind }: Pick<MentionTarget, "plugin" | "kind">): boolean =>
  plugin === undefined && kind === "skill";
export const signOf = (target: Pick<MentionTarget, "plugin" | "kind">): Sign => (isSkill(target) ? "$" : "@");

/** Whether it speaks of what came with its own message, and of nothing that is found elsewhere. */
export const isAttached = ({ plugin, kind }: Pick<MentionTarget, "plugin" | "kind">): boolean =>
  plugin === undefined && (kind === "attachment" || kind === "capture");

/** The label of a link, without the sign before it. */
export const withoutSign = (label: string): string => label.replace(/^[@$/]/, "");

export const renderMention = (mention: Mention): string =>
  `[${signOf(mention)}${escaped(mention.label)}](${mentionHref(mention)})`;

const WHOLE_LINK = new RegExp(`^${LINK.source}$`);

/**
 * Parses a link passed to a tool: any `loft:` href, a Markdown mention link that is the whole input, or a whole-message
 * link such as `loft:message/<thread>/<position>` (with or without a sub-path).
 */
export function parseMentionLink(input: string): MentionTarget | undefined {
  const trimmed = input.trim();
  const parsed = parseMentionHref(trimmed);
  if (parsed !== undefined) {
    return parsed;
  }
  const href = WHOLE_LINK.exec(trimmed)?.groups?.["href"];
  if (href !== undefined) {
    const fromLink = parseMentionHref(href);
    if (fromLink !== undefined) {
      return fromLink;
    }
  }
  const place = OF_MESSAGE.exec(href ?? trimmed)?.groups?.["place"];
  const id = place === undefined ? undefined : decodedId(place);
  return id !== undefined && parseMessagePlace(id) !== undefined ? { kind: "message", id } : undefined;
}

export function parseMentionHref(href: string): MentionTarget | undefined {
  const setting = OF_SETTINGS.exec(href)?.groups?.["setting"];
  if (setting !== undefined) {
    const id = decodedId(setting);
    return id !== undefined && parseSettingsId(id) !== undefined ? { kind: "settings", id } : undefined;
  }
  const own = OWN.exec(href)?.groups;
  if (own !== undefined) {
    const { kind, id } = own;
    return id !== undefined && isMentionKind(kind) && !["equipment", "message", "file", "settings"].includes(kind)
      ? { kind, id }
      : undefined;
  }
  const ofServer = OF_SERVER_SKILL.exec(href)?.groups?.["id"];
  if (ofServer !== undefined) {
    return { kind: "skill", id: ofServer };
  }
  const ref = OF_EQUIPMENT.exec(href)?.groups?.["ref"];
  if (ref !== undefined) {
    return isInstanceRef(ref) ? { kind: "equipment", id: ref } : undefined;
  }
  const { place, comment } = OF_MESSAGE.exec(href)?.groups ?? {};
  if (place !== undefined) {
    const id = decodedId(place);
    return id !== undefined && parseFragmentId(id) !== undefined
      ? { kind: "message", id, ...(comment === undefined ? {} : { comment: decodedId(comment) ?? "" }) }
      : undefined;
  }
  const file = OF_FILE.exec(href)?.groups?.["file"];
  if (file !== undefined) {
    const id = decodedId(file);
    return id !== undefined && parseFileId(id) !== undefined ? { kind: "file", id } : undefined;
  }
  const { plugin, kind, id } = OF_PLUGIN.exec(href)?.groups ?? {};
  const decoded = id === undefined ? undefined : decodedId(id);
  // What begins as something of Loft's own and is none of that is no plugin's either.
  return kind !== undefined && decoded !== undefined && isPluginId(plugin) && !isMentionKind(plugin)
    ? { plugin, kind, id: decoded }
    : undefined;
}

/** A text in pieces: words, and links to things of Loft, each with what it is of. */
export function piecesOf(text: string): ReadonlyArray<{ readonly text: string; readonly mention?: Mention }> {
  const pieces: Array<{ readonly text: string; readonly mention?: Mention }> = [];
  let end = 0;
  for (const { 0: link, index, groups } of text.matchAll(LINK)) {
    const target = parseMentionHref(groups?.["href"] ?? "");
    if (target !== undefined) {
      if (index > end) {
        pieces.push({ text: text.slice(end, index) });
      }
      pieces.push({ text: link, mention: { ...target, label: unescaped(groups?.["label"] ?? "") } });
      end = index + link.length;
    }
  }
  if (end < text.length) {
    pieces.push({ text: text.slice(end) });
  }
  return pieces;
}

const commentIn = (mention: Mention) => (mention.plugin === undefined ? mention.comment : undefined);
const spokenOf = (text: string): ReadonlyArray<Mention> => piecesOf(text).flatMap(({ mention }) => mention ?? []);

/** All that a text speaks of, also in what is said of the words that it cites. */
export function mentionsIn(text: string): ReadonlyArray<Mention> {
  const all: Array<Mention> = [];
  for (const mention of spokenOf(text)) {
    all.push(mention, ...spokenOf(commentIn(mention) ?? ""));
  }
  return all;
}

/** The text with something else in the place of each mention. */
export const replaceMentions = (text: string, write: (mention: Mention, link: string) => string): string =>
  text.replace(LINK, (link, label: string, href: string) => {
    const target = parseMentionHref(href);
    return target === undefined ? link : write({ ...target, label: unescaped(label) }, link);
  });

/** The same, also in what is said of the words that it cites. */
export const replaceAllMentions = (text: string, write: (mention: Mention, link: string) => string): string =>
  replaceMentions(text, (mention, link) =>
    mention.plugin === undefined && mention.comment !== undefined
      ? renderMention({ ...mention, comment: replaceMentions(mention.comment, write) })
      : write(mention, link),
  );

/**
 * The text with mentions as a person would write them: `@Fix login`, `“use the second one” why?` for a quote, and the
 * name alone of a file that came with it.
 */
export const withPlainMentions = (text: string): string =>
  replaceMentions(text, (mention) =>
    mention.plugin === undefined && mention.kind === "message"
      ? `“${mention.label}” ${withPlainMentions(mention.comment ?? "")}`.trimEnd()
      : isAttached(mention)
        ? mention.label
        : `${signOf(mention)}${mention.label}`,
  );

/** Words from a thread that a message cites, with what the person says of them. */
export interface CitedWords {
  readonly kind: "message";
  readonly id: string;
  readonly label: string;
  readonly comment: string;
}

const asCited = (mention: Mention): CitedWords | undefined =>
  mention.plugin === undefined && mention.kind === "message" && mention.comment !== undefined
    ? { kind: "message", id: mention.id, label: mention.label, comment: mention.comment }
    : undefined;

/**
 * A message as it is read: what somebody wrote, and below it what they cite. Citations are lines of their own at the end
 * of the text. What cites something elsewhere only speaks of it.
 */
export function citedBelow(text: string): { readonly body: string; readonly citations: ReadonlyArray<CitedWords> } {
  const lines = text.split("\n");
  const citations: Array<CitedWords> = [];
  for (let line = lines.at(-1); line !== undefined; line = lines.at(-1)) {
    const cited = spokenOf(line).flatMap((mention) => asCited(mention) ?? []);
    const isCited =
      cited.length > 0 &&
      replaceMentions(line, (mention, link) => (asCited(mention) === undefined ? link : "")).trim() === "";
    if (!isCited && (line.trim() !== "" || lines.length === 1)) {
      break;
    }
    citations.unshift(...cited);
    lines.pop();
  }
  return citations.length === 0 ? { body: text, citations } : { body: lines.join("\n"), citations };
}

/** The other way: a message as it is sent. */
export const withCitations = (body: string, citations: ReadonlyArray<CitedWords>): string =>
  [body, citations.map(renderMention).join("\n")].filter((part) => part !== "").join("\n\n");
