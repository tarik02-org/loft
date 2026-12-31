import { EnvironmentId } from "@loft/domain/Environment";
import { InstanceRef } from "@loft/domain/Equipment";
import type { Instance } from "@loft/domain/Instance";
import type { Sign } from "@loft/domain/Mention";
import { resolve } from "@loft/domain/Settings";
import { TerminalId } from "@loft/domain/Terminal";
import { McpServerName } from "@loft/domain/McpServer";
import { SkillName } from "@loft/domain/Skill";
import { ProjectId } from "@loft/domain/Project";
import { ZoneId } from "@loft/domain/Zone";
import type { JSONContent } from "@tiptap/core";
import { expect, it } from "vite-plus/test";

import { toMarkdown } from "@loft/domain/toMarkdown";
import { suggested } from "@loft/client/message/mentionable";
import { listOf } from "@loft/client/message/serverSkills";
import { skillsFor } from "@loft/client/message/skillSearch";
import { documentOf } from "@loft/domain/documentOf";
import { projectOf, threadOf } from "@loft/domain/testing/threads";
import { ALL_ZONES, onlyIn } from "@loft/domain/Zones";

const text = (value: string, ...marks: ReadonlyArray<string>): JSONContent => ({
  type: "text",
  text: value,
  marks: marks.map((type) => ({ type })),
});
const node = (type: string, ...content: Array<JSONContent>): JSONContent => ({ type, content });
const paragraph = (...content: Array<JSONContent>) => node("paragraph", ...content);
const lineBreak = { type: "hardBreak" };
const markdown = (...content: Array<JSONContent>) => toMarkdown(node("doc", ...content));

it("sends what was typed as it was typed", () => {
  const command = "$ ls *.ts | grep -v '_test' > <out> # [x]";
  expect(markdown(paragraph(text(command)))).toBe(command);
  const lines = [paragraph(text("one")), paragraph(), paragraph(text("  two"), lineBreak, text("three"))];
  expect(markdown(...lines, node("blockquote", paragraph(text("said"))), paragraph(text("four")))).toBe(
    "one\n\n  two\nthree\n\n> said\n\nfour",
  );
});

it("writes formatting as Markdown", () => {
  expect(markdown(paragraph(text("a "), text(" b ", "bold", "italic"), text("c", "code")))).toBe("a  ***b*** `c`");
  const link = { type: "text", text: "docs", marks: [{ type: "link", attrs: { href: "https://a.b" } }] };
  const bare = { type: "text", text: "https://a.b", marks: [{ type: "link", attrs: { href: "https://a.b" } }] };
  expect(markdown(paragraph(link, text(" "), bare))).toBe("[docs](https://a.b) https://a.b");
  expect(markdown({ type: "heading", attrs: { level: 2 }, content: [text("Plan")] })).toBe("## Plan");
});

it("keeps lists in lists, and code in fences that hold it", () => {
  const inner = node("bulletList", node("listItem", paragraph(text("deep"))));
  const list = {
    ...node("orderedList", node("listItem", paragraph(text("one")), inner), node("listItem", paragraph(text("two")))),
    attrs: { start: 9 },
  };
  expect(markdown(list)).toBe("9. one\n   - deep\n10. two");
  const code = { type: "codeBlock", attrs: { language: "md" }, content: [text("```\nx\n```")] };
  expect(markdown(node("blockquote", paragraph(text("said")), code))).toBe(
    "> said\n>\n> ````md\n> ```\n> x\n> ```\n> ````",
  );
});

it("writes a mention as a link that says what it is", () => {
  const mention = { type: "mention", attrs: { kind: "environment", id: "9f", label: "nimbus" } };
  expect(markdown(paragraph(text("on "), mention, text(" now")))).toBe("on [@nimbus](loft:environment/9f) now");
  const pull = { type: "mention", attrs: { plugin: "coding", kind: "pull", id: "a/b/1", label: "#1" } };
  expect(markdown(paragraph(pull))).toBe("[@#1](loft:coding/pull/a/b/1)");
});

const [work, home] = [ZoneId.make("work"), ZoneId.make("home")];
const configured = { settings: {} };
const instance = (ref: string, about: string, zoneIds: ReadonlyArray<ZoneId> | null = null): Instance => ({
  ref: InstanceRef.make(ref),
  kindName: "Thing",
  about,
  zones: zoneIds === null ? ALL_ZONES : onlyIn(...zoneIds),
  problem: null,
  usual: null,
  place: { page: "mcp", row: null },
  canBeMain: false,
  canRename: false,
  isTemporary: false,
});
const known = {
  equipment: [
    instance("skill/pdf-forms", "Fills forms."),
    instance("skill/release-notes", "Writes about usr."),
    instance("aperture/work", "browsers", [work]),
    instance("aperture/own", "browsers", [home]),
  ],
  requests: [],
  subscriptions: [],
  waits: [],
  outcomes: [],
  zones: [
    { id: work, name: "work", isUsual: true, ...configured },
    { id: home, name: "home", isUsual: false, ...configured },
  ],
  environments: [
    { id: EnvironmentId.make("nimbus"), name: "nimbus", target: { _tag: "Local" as const }, zones: onlyIn(work) },
    { id: EnvironmentId.make("laptop"), name: "laptop", target: { _tag: "Local" as const }, zones: onlyIn(home) },
  ],
  projects: [
    projectOf("chat", { zoneId: work, name: "chat", touchedAt: 9 }),
    projectOf("shop", { zoneId: work, name: "shop" }),
    projectOf("atWork", { zoneId: work, name: "atWork", parentId: ProjectId.make("shop") }),
    projectOf("beside", { zoneId: work, name: "beside", parentId: ProjectId.make("shop") }),
    projectOf("inside", { zoneId: work, name: "inside", parentId: ProjectId.make("atWork") }),
    projectOf("atHome", { zoneId: home, name: "atHome" }),
  ],
  threads: [threadOf("atWork"), threadOf("atHome"), threadOf("chat")],
  older: [],
};
const shell = (id: string) => ({
  id: TerminalId.make(id),
  environmentId: EnvironmentId.make("nimbus"),
  projectId: ProjectId.make("atWork"),
  threadId: null,
  callId: null,
  title: "nimbus",
  state: "running" as const,
  exitCode: null,
});
const settings = resolve([
  {
    source: { kind: "global", id: null, name: "" },
    settings: { equipment: { "skill/pdf-forms": "off", "skill/release-notes": "on" } },
  },
]);
const offered = (query: string, projectId?: string, sign: Sign = "@") => {
  const project = known.projects.find(({ id }) => id === projectId);
  const equipment = project ?? { parentId: null, environmentIds: [], zoneId: work, equipment: [] };
  const terminals = [shell("one"), shell("two")];
  return suggested(known, { equipment, project, terminals, settings }, sign, query).map(({ label }) => label);
};

it("offers only what a project's zone has", () => {
  expect(offered("", "atWork")).toEqual([
    "nimbus",
    "aperture/work",
    "terminal nimbus",
    "terminal nimbus 2",
    // Projects near to it first, whenever they were used: itself, what it is in, what is in it, and what is beside it.
    "atWork",
    "shop",
    "inside",
    "beside",
    "chat",
    "Title chat",
    "Title atWork",
  ]);
  expect(offered("title", "atHome")).toEqual(["Title atHome"]);
  expect(offered("title")).toEqual(["Title chat", "Title atWork"]);
});

it("finds by kind and by any part of a name", () => {
  // By where it is too.
  expect(offered("project shop", "chat")).toEqual(["shop", "atWork", "beside", "inside"]);
  expect(offered("term", "atWork")).toEqual(["terminal nimbus", "terminal nimbus 2"]);
  expect(offered("nothing", "atWork")).toEqual([]);
});

it("offers skills after a slash, those that are not turned off, and none for a path", () => {
  expect(offered("", undefined, "/")).toEqual(["release-notes"]);
  expect(offered("Notes", undefined, "/")).toEqual(["release-notes"]);
  expect(offered("usr", undefined, "/")).toEqual([]);
  const called = { type: "mention", attrs: { kind: "skill", id: "pdf-forms", label: "pdf-forms" } };
  expect(markdown(paragraph(called, text(" this")))).toBe("[$pdf-forms](loft:skill/pdf-forms) this");
});

const skill = (id: string, hint: string) => ({ kind: "skill" as const, id, label: id, hint });

it("finds skills after a dollar by their names and by what is said of them, the best first", () => {
  const skills = [
    skill("release-notes", "Writes notes of what was merged, as a form that people read."),
    skill("fill-in", "Fills PDF forms."),
    skill("pdf-forms", "Reads and makes documents."),
    skill("forms", "Checks a questionnaire."),
    skill("3d-print", "Prepares models at home, 5 at a time."),
  ];
  const found = (query: string) => skillsFor(skills, query).map(({ id }) => id);
  expect(found("")).toEqual(skills.map(({ id }) => id));
  // Its name, a name with it, and then what speaks of it.
  expect(found("form")).toEqual(["forms", "pdf-forms", "release-notes", "fill-in"]);
  expect(found("Forms")).toEqual(["forms", "pdf-forms", "fill-in"]);
  // Every part of what was typed counts, in any order.
  expect(found("forms-pdf")).toEqual(["pdf-forms", "fill-in"]);
  expect(found("questionnaire")).toEqual(["forms"]);
  expect(found("3d")).toEqual(["3d-print"]);
  expect(found("nothing")).toEqual([]);
});

it("finds skills of servers with one's own, which come first where both are called so", () => {
  const ofServer = (server: string, name: string, hint: string) => ({ ...skill(`${server}/${name}`, hint), name });
  const skills = [
    skill("forms", "Fills forms."),
    skill("office-hours", "Says who is there."),
    ofServer("office", "forms", "Fills forms by the rules of the office."),
    ofServer("office", "stamps", "Puts a stamp on a letter."),
  ];
  const found = (query: string) => skillsFor(skills, query).map(({ id }) => id);
  expect(found("forms")).toEqual(["forms", "office/forms"]);
  expect(found("stamp")).toEqual(["office/stamps"]);
  // By the server too.
  expect(found("office")).toEqual(["office-hours", "office/forms", "office/stamps"]);
});

it("says of each server that gave no skills why, and has those of the others", () => {
  const [office, slow, locked, partly, away] = ["office", "slow", "locked", "partly", "away"].map((name) =>
    McpServerName.make(name),
  );
  const servers = [office, slow, locked, partly, away].filter((name) => name !== undefined);
  const forms = { name: SkillName.make("forms"), description: "Fills forms." };
  const { skills, notes } = listOf(servers, [
    { skills: [forms], leftOut: 0, problem: null },
    undefined,
    { skills: [], leftOut: 0, problem: { kind: "SignIn", text: "It asks to sign in." } },
    { skills: [forms], leftOut: 2, problem: null },
    new Error("The connection was lost"),
  ]);
  expect(skills.map(({ id, hint }) => [id, hint])).toEqual([
    ["office/forms", "Fills forms."],
    ["partly/forms", "Fills forms."],
  ]);
  expect(notes).toEqual([
    { server: "slow", text: undefined },
    { server: "locked", text: "It asks to sign in." },
    { server: "partly", text: expect.stringContaining("2 skills can't be used") },
    { server: "away", text: "The connection was lost" },
  ]);
});

it("offers none for a dollar that means something else", () => {
  const skills = [skill("home", "Costs 5 at home, on the path.")];
  for (const query of ["HOME", "PATH", "5", "5.00", "(home)", "{home}", "home/bin", "_", "$"]) {
    expect(skillsFor(skills, query)).toEqual([]);
  }
  expect(skillsFor(skills, "home")).toHaveLength(1);
});

it("does not offer after a dollar what is turned off, and the rest as after a slash", () => {
  expect(offered("", undefined, "$")).toEqual(["release-notes"]);
  expect(offered("pdf", undefined, "$")).toEqual([]);
  expect(offered("usr", undefined, "$")).toEqual(["release-notes"]);
});

it("brings back a call that was sent", () => {
  const called = { type: "mention", attrs: { plugin: null, kind: "skill", id: "forms", label: "forms" } };
  const document = node("doc", paragraph(called, { type: "text", text: " this" }));
  const sent = "[$forms](loft:skill/forms) this";
  expect(documentOf(sent)).toEqual(document);
  expect(toMarkdown(documentOf(sent))).toBe(sent);
});
