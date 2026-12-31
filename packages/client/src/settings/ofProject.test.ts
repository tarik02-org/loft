import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { refOf } from "@loft/domain/Equipment";
import type { Line, Thing } from "@loft/domain/Permission";
import { PolicyId } from "@loft/domain/Policy";
import type { Holding, Policy } from "@loft/domain/Policy";
import { ProjectId } from "@loft/domain/Project";
import { TemplateId } from "@loft/domain/Template";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { expect, it } from "vite-plus/test";

import { likelyIn, rulesAround } from "#/settings/ofProject.ts";

const project = { id: ProjectId.make("bot"), name: "Harbour bot" };
const parent = { id: ProjectId.make("harbour"), name: "Harbour" };
const zone = { id: ZoneId.make("work"), name: "Work" };
const at = ({ id }: { readonly id: ProjectId }): Holding => ({ _tag: "Project", projectId: id });
const line = (tool: string, word: Line["word"] = "allow"): Line => ({ thing: { _tag: "Tool", tool }, word });
const policy = (name: string, holds: ReadonlyArray<Holding>, ...lines: ReadonlyArray<Line>): Policy => ({
  id: PolicyId.make(name),
  name,
  lines,
  holds,
});

it("tells what else holds there, the widest first, and of the same thing the strictest", () => {
  const all = [
    policy("Harbour bot", [at(project)], line("own/tool")),
    policy("Both", [at(project), at(parent)], line("both/tool")),
    policy("Of all", [{ _tag: "Everywhere" }], line("pulls/merge")),
    policy("Careful", [{ _tag: "Everywhere" }], line("pulls/merge", "never")),
    policy("Office", [{ _tag: "Zone", zoneId: zone.id }], line("mail/send", "ask")),
    policy("Other", [{ _tag: "Zone", zoneId: ZoneId.make("home") }], line("mail/read")),
  ];
  expect(
    rulesAround(all, project, zone, [parent]).map(({ source, lines }) => [source.kind, source.name, lines]),
  ).toEqual([
    ["global", "Everywhere", [line("pulls/merge", "never")]],
    ["zone", "Work", [line("mail/send", "ask")]],
    ["project", "Harbour", [line("both/tool")]],
    ["policy", "Both", [line("both/tool")]],
  ]);
});

const secret = (name: string, threadId: ThreadId | null) => ({
  ref: CredentialRef.make(`loft/${name}`),
  uses: [{ by: "command", at: "", threadId, first: 0, last: 0, count: 1 } as const],
});

it("finds the logins, templates and environments that threads of the project had", () => {
  const [here, elsewhere] = [ThreadId.make("here"), ThreadId.make("elsewhere")];
  const [node, rust, usual] = ["node", "rust", "usual"].map((id) => TemplateId.make(id));
  if (node === undefined || rust === undefined || usual === undefined) {
    throw new Error("There are three");
  }
  const ids = ["box", "nimbus", "brought", "other"].map((id) => EnvironmentId.make(id));
  const [box, nimbus] = ids;
  const found = likelyIn({
    threads: [{ id: here, equipment: [{ ref: refOf("env", "brought"), isHere: true, by: "agent" }] }],
    environmentIds: ids.filter((id) => id === box || id === nimbus),
    template: usual,
    environments: ids.map((id) => ({
      id,
      name: id,
      target: id === box ? { _tag: "Made", templateId: node } : { _tag: "Ssh", host: "host.invalid" },
    })),
    templates: [node, rust, usual].map((id) => ({ id, name: id })),
    secrets: [
      secret("used", here),
      secret("of-others", elsewhere),
      secret("by-server", null),
      { ...secret("pasted", here), isOfThread: true },
    ],
  });
  expect(found).toEqual([
    { _tag: "Credential", ref: CredentialRef.make("loft/used") },
    { _tag: "Own", what: "bring", target: "template/node" },
    { _tag: "Own", what: "bring", target: "template/usual" },
    { _tag: "Equipment", ref: "env/nimbus" },
    { _tag: "Equipment", ref: "env/brought" },
  ] satisfies ReadonlyArray<Thing>);
});
