import { expect, it } from "vite-plus/test";

import {
  citedBelow,
  mentionHref,
  mentionsIn,
  parseMentionLink,
  renderMention,
  withCitations,
  withPlainMentions,
} from "./Mention.ts";
import type { Mention } from "./Mention.ts";
import { EnvironmentId } from "./Environment.ts";
import { fileId, parseFileId } from "./FilePlace.ts";
import { PluginId } from "./Plugin.ts";
import { parseMessagePlace } from "./Reference.ts";
import { ProjectId } from "./Project.ts";
import { RepositoryId } from "./Repository.ts";

const thread: Mention = { kind: "thread", id: "0a1b-2c", label: "Fix [the] login \\ page" };
const environment: Mention = { kind: "environment", id: "9f", label: "nimbus" };

it("finds in a text the mentions that were written into it", () => {
  const text = `Look at ${renderMention(thread)} on ${renderMention(environment)}, please.`;
  expect(mentionsIn(text)).toEqual([thread, environment]);
  expect(withPlainMentions(text)).toBe("Look at @Fix [the] login \\ page on @nimbus, please.");
});

it("calls a skill by its name", () => {
  const forms: Mention = { kind: "skill", id: "pdf-forms", label: "pdf-forms" };
  expect(renderMention(forms)).toBe("[$pdf-forms](loft:skill/pdf-forms)");
  expect(mentionsIn(`${renderMention(forms)} fill this`)).toEqual([forms]);
  expect(withPlainMentions(`${renderMention(forms)} fill this`)).toBe("$pdf-forms fill this");
});

it("calls a skill of an MCP server by both names", () => {
  const forms: Mention = { kind: "skill", id: "office/forms", label: "office/forms" };
  expect(renderMention(forms)).toBe("[$office/forms](loft:skill/office/forms)");
  expect(mentionsIn(`${renderMention(forms)} fill this`)).toEqual([forms]);
  // Neither a longer path nor what leads out of it is one.
  expect(mentionsIn("[$x](loft:skill/office/forms/more) [$y](loft:skill/../forms) [$z](loft:skill/office/)")).toEqual(
    [],
  );
});

it("leads to a setting everywhere, in a zone or in a project", () => {
  const ids = ["models", "general/part:settle", "zone/0a-1b/plugin.notes", "project/2c/general/skill (old)/x"];
  for (const id of ids) {
    const setting: Mention = { kind: "settings", id, label: "Settle automatically" };
    expect(mentionsIn(`See ${renderMention(setting)}, and tell.`)).toEqual([setting]);
  }
  expect(mentionHref({ kind: "settings", id: "general/part:settle" })).toBe("loft:settings/general/part:settle");
  expect(mentionsIn("[@x](loft:settings/zone/0a) [@y](loft:settings/No) [@z](loft:settings/)")).toEqual([]);
});

it("takes other links for what they are", () => {
  const text = "[@me](https://example.com) [x](loft:thread/1) [@y](loft:file/1) [@z](loft:thread/../1) @nimbus";
  expect(mentionsIn(text)).toEqual([]);
  expect(withPlainMentions(text)).toBe(text);
});

it("speaks of what a plugin has by any ID", () => {
  const pull: Mention = {
    plugin: PluginId.make("coding"),
    kind: "pull",
    id: "0a1b/acme/app (old)/12?a=б&b=%",
    label: "#12 Fix [login]",
  };
  const text = `See ${renderMention(pull)}, and tell.`;
  expect(text).toContain("](loft:coding/pull/0a1b/acme/app%20%28old%29/12%3F");
  expect(mentionsIn(text)).toEqual([pull]);
  expect(withPlainMentions(text)).toBe("See @#12 Fix [login], and tell.");
  // Loft's own kinds are no names of plugins, and an ID that says nothing is no link.
  expect(mentionsIn("[@x](loft:Forges/pull/1) [@y](loft:coding/pull/) [@z](loft:coding/pull/%E0%A4%A)")).toEqual([]);
});

it("speaks of words in a message, by their place", () => {
  const said: Mention = {
    kind: "message",
    id: "ab-1/42/toolCalls/0/arguments/a (b)/3-9",
    label: "use the [second] one",
  };
  const text = `As in ${renderMention(said)}.`;
  expect(text).toContain("](loft:message/ab-1/42/toolCalls/0/arguments/a%20%28b%29/3-9)");
  expect(mentionsIn(text)).toEqual([said]);
  expect(withPlainMentions(text)).toBe("As in “use the [second] one”.");
  // What is no place is no link, and nothing of a plugin that has this name.
  expect(mentionsIn("[@x](loft:message/ab-1) [@y](loft:message/ab-1/42/text)")).toEqual([]);
});

it("has what a person says of the words in the link, whatever they write", () => {
  const comment = "why (this)?\nбо «ні» & 100% #1 👍";
  const said: Mention = { kind: "message", id: "ab-1/42/text/3-9", label: "use it", comment };
  const text = `${renderMention(said)} ${renderMention({ kind: "message", id: "ab-1/42/text/3-9", label: "use it" })}`;
  expect(text).not.toMatch(/\n|this\)/);
  expect(mentionsIn(text)).toEqual([said, { kind: "message", id: "ab-1/42/text/3-9", label: "use it" }]);
  expect(withPlainMentions(text)).toBe(`“use it” ${comment} “use it”`);
});

it("finds what a person speaks of in what they say of the words", () => {
  const spokenOf: Mention = { kind: "equipment", id: "ssh/tide_mill", label: "ssh/tide_mill" };
  const said: Mention = {
    kind: "message",
    id: "ab-1/42/text/3-9",
    label: "use it",
    comment: `there: ${renderMention(spokenOf)}`,
  };
  expect(mentionsIn(`See ${renderMention(said)}`)).toEqual([said, spokenOf]);
  expect(withPlainMentions(renderMention(said))).toBe("“use it” there: @ssh/tide_mill");
});

const cited = (id: string, comment: string) => ({ kind: "message", id, label: "use [it]", comment }) as const;
const [first, second] = [cited("ab-1/42/text/3-9", "why?\nnow"), cited("ab-1/7/text/0-2", "")];
const spokenOf = renderMention({ kind: "message", id: "ab-1/9/text/0-1", label: "a place" });

it("has citations below what somebody wrote, in their order, also those without a comment or a text", () => {
  for (const [body, citations] of [
    [`Look at ${spokenOf}:\n\n- one`, [first, second]],
    ["", [second, first, first]],
    [spokenOf, []],
    ["```\ncode\n```", [second]],
  ] as const) {
    expect(citedBelow(withCitations(body, citations))).toEqual({ body, citations });
  }
  expect(withPlainMentions(withCitations("Hm", [first, second]))).toBe("Hm\n\n“use [it]” why?\nnow\n“use [it]”");
});

it("takes for a citation only what stands at the end, on lines of its own", () => {
  const link = renderMention(first);
  for (const text of [`Compare ${link} with ${spokenOf}`, `Before\n${link}\nafter`, `${link} and ${spokenOf}`]) {
    expect(citedBelow(text)).toEqual({ body: text, citations: [] });
  }
  expect(citedBelow(`${link}, please.\n\n${link} ${renderMention(second)} \n`)).toEqual({
    body: `${link}, please.`,
    citations: [first, second],
  });
});

it("speaks of one file or folder, by its place and its path", () => {
  const files = [
    { place: { _tag: "Repository", repositoryId: RepositoryId.make("9f-2") }, path: "src/[id]/a (b).ts" },
    { place: { _tag: "Environment", environmentId: EnvironmentId.make("e-1") }, path: ".profile" },
    { place: null, path: "/workspace/план.md" },
    { place: { _tag: "Repository", repositoryId: RepositoryId.make("9f-2") }, path: "src/[id]/" },
    { place: { _tag: "Repository", repositoryId: RepositoryId.make("9f-2") }, path: "" },
    { place: null, path: "/workspace/notes/" },
  ] as const;
  for (const file of files) {
    const mention: Mention = { kind: "file", id: fileId(ProjectId.make("p-1"), file), label: "a file" };
    expect(mentionsIn(`See ${renderMention(mention)}.`)).toEqual([mention]);
    expect(parseFileId(mention.id)).toEqual({ projectId: "p-1", ...file });
  }
  expect(mentionsIn("[@x](loft:file/p-1/shared/) [@y](loft:file/p-1/elsewhere:1/a.ts)")).toEqual([]);
});

it("parses whole-message links and sub-paths for tools without treating them as inline citations", () => {
  expect(parseMentionLink("loft:message/ab-1/42")).toEqual({ kind: "message", id: "ab-1/42" });
  expect(parseMentionLink("loft:message/ab-1/42/text")).toEqual({ kind: "message", id: "ab-1/42/text" });
  expect(parseMentionLink("[@quote](loft:message/ab-1/42)")).toEqual({ kind: "message", id: "ab-1/42" });
  expect(parseMentionLink("loft:message/ab-1/42/text/0-12")).toEqual({ kind: "message", id: "ab-1/42/text/0-12" });
  expect(parseMentionLink("loft:message/ab-1")).toBeUndefined();
  expect(parseMentionLink("loft:message/ab-1/notanumber")).toBeUndefined();
  expect(parseMentionLink("Please review [@this](loft:message/ab-1/42) before merging…")).toBeUndefined();
  expect(parseMentionLink("Please review [@this](loft:message/ab-1/42/text/0-5) before merging…")).toBeUndefined();
  expect(parseMessagePlace("ab-1/42")).toEqual({ threadId: "ab-1", position: 42 });
  expect(parseMessagePlace("ab-1/42/text")).toEqual({ threadId: "ab-1", position: 42, path: "/text" });
  expect(parseMessagePlace("ab-1/42/text/0-12")).toBeUndefined();
});
