import { NotFound } from "@loft/domain/error";
import { atAddress, McpServerName } from "@loft/domain/McpServer";
import { SkillName } from "@loft/domain/Skill";
import { NO_ZONE } from "@loft/domain/Zones";
import { connectHttp } from "@loft/mcp/connect";
import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";

import { manifest } from "./support/fakes/manifest.ts";
import { serveSkills } from "./support/fakes/skillServer.ts";
import { makeSkillsHere } from "./support/kits/skillsHere.ts";

const office = McpServerName.make("office");
const forms = SkillName.make("forms");

it.live("keeps a server's skill as it was approved, and shows what the server changed since", () =>
  Effect.gen(function* () {
    const files: Record<string, string> = {
      "forms/SKILL.md": manifest("forms"),
      "forms/references/GUIDE.md": "Use a pen.",
      "sums/SKILL.md": manifest("sums"),
    };
    const { url, reload } = yield* serveSkills(files);
    const { skills, update, find, texts } = yield* makeSkillsHere({
      list: Effect.succeed([
        { name: office, title: office, at: atAddress(url, true), signIn: { _tag: "None" }, zones: NO_ZONE },
      ]),
      // Connected to anew each time.
      connect: (name) =>
        name === office
          ? connectHttp({ name, url, privateHosts: ["127.0.0.1"] })
          : Effect.fail(new NotFound({ entity: "McpServer", id: name })),
    });

    const servers = yield* skills.servers;
    const offer = yield* skills.look({ _tag: "Server", server: office });
    const [found] = offer.skills;
    yield* skills.choose({
      offerId: offer.id,
      add: [{ folder: found?.folder ?? "", name: forms }],
      update: [],
      remove: [],
    });
    yield* skills.check(forms);
    const before = yield* find(forms);

    files["forms/references/GUIDE.md"] = "Use a gun.";
    files["forms/scripts/x.sh"] = "echo";
    yield* reload;
    const unasked = yield* texts(forms);
    yield* skills.check(forms);
    const after = { state: yield* find(forms), current: yield* texts(forms), newer: yield* texts(forms, "newer") };
    yield* update({ _tag: "Server", server: office }, forms);
    const taken = yield* texts(forms);

    delete files["forms/SKILL.md"];
    delete files["forms/references/GUIDE.md"];
    delete files["forms/scripts/x.sh"];
    yield* reload;
    yield* skills.check(forms);

    expect(servers).toEqual(["office"]);
    expect(offer.skills.map(({ name, problems }) => [name, problems])).toEqual([
      ["forms", []],
      ["sums", []],
    ]);
    expect(before).toMatchObject({ source: { _tag: "Server", server: "office" }, newer: null, problem: null });
    const approved = { "SKILL.md": manifest("forms"), "references/GUIDE.md": "Use a pen." };
    const changed = { "SKILL.md": manifest("forms"), "references/GUIDE.md": "Use a gun.", "scripts/x.sh": "echo" };
    expect(unasked).toEqual(approved);
    expect(after.state?.newer).not.toBeNull();
    expect([after.current, after.newer]).toEqual([approved, changed]);
    expect(taken).toEqual(changed);
    expect((yield* find(forms))?.problem).toContain("no longer at its source");
    expect(yield* texts(forms)).toEqual(changed);
  }),
);
