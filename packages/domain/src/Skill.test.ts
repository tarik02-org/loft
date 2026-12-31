import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { linesWithHidden, showHidden, withoutHidden } from "./hiddenText.ts";
import { McpServerName } from "./McpServer.ts";
import { groupFrom, isSkillName, RepositoryFolder, RepositoryRef, RepositoryUrl } from "./Skill.ts";
import type { RepositoryPlace } from "./Skill.ts";

const isUrl = Schema.is(RepositoryUrl);
const isRef = Schema.is(RepositoryRef);
const isFolder = Schema.is(RepositoryFolder);
const accepted = (is: (text: string) => boolean, texts: ReadonlyArray<string>) => texts.filter(is);

it("takes the names that the specification takes", () => {
  const good = ["pdf", "pdf-processing", "a1", "9", "x".repeat(64)];
  const bad = ["", "PDF", "-pdf", "pdf-", "pdf--x", "a_b", "a b", "../x", "x".repeat(65), "ю"];
  expect(accepted(isSkillName, [...good, ...bad])).toEqual(good);
});

it("takes addresses of repositories, and none that git would run or that has a password in it", () => {
  const good = [
    "https://github.com/anthropics/skills",
    "http://127.0.0.1:8080/a.git",
    "ssh://git@host.example:2222/a/b.git",
    "git@github.com:anthropics/skills.git",
  ];
  const bad = [
    "https://mira:token@github.com/a/b",
    "https://token@github.com/a/b",
    "https://github.com/a/b?private_token=x",
    "https://-x/a",
    "https://github.com",
    "ext::sh -c id",
    "file:///etc",
    "/etc",
    "--upload-pack=id",
    "-oProxyCommand=id@host:path",
    "ssh://-oProxyCommand=id/x",
    "git@host:-x",
  ];
  expect(accepted(isUrl, [...good, ...bad])).toEqual(good);
});

it("takes branches and folders, and nothing that leads elsewhere", () => {
  const refs = ["main", "feature/two", "v1.2"];
  expect(accepted(isRef, [...refs, "-x", "a..b", "a:b", "a b", "", "x^", "/x", "x.lock"])).toEqual(refs);
  const folders = ["", "skills", "a/b c/.d"];
  expect(accepted(isFolder, [...folders, "/a", "a/", "a/../b", "..", ".", "a//b"])).toEqual(folders);
});

const from = (url: string, more: Partial<RepositoryPlace> = {}) =>
  groupFrom({ _tag: "Repository", url, ref: null, folder: "a", credential: null, ...more });
it("puts skills of one repository and branch together, however its address is written", () => {
  const same = [
    "https://github.com/tides/skills",
    "https://GitHub.com/tides/skills.git",
    "https://github.com:443/tides/skills/",
    "git@github.com:tides/skills.git",
    "ssh://git@github.com:22/tides/skills.git",
  ].map((url) => from(url)?.key);
  expect(new Set(same)).toEqual(new Set(["skill/github.com/tides/skills/*"]));
  expect(from("https://github.com/tides/skills", { folder: "b" })?.key).toBe(same[0]);

  expect(from("https://github.com/tides/skills", { ref: "feature/two" })).toEqual({
    key: "skill/github.com/tides/skills@feature/two/*",
    name: "tides/skills",
    at: "github.com · feature/two",
  });
  const others = [
    "https://github.com/tides/Skills",
    "https://gitlab.com/tides/skills",
    "http://github.com:8080/tides/skills",
  ];
  expect(others.filter((url) => from(url)?.key === same[0])).toEqual([]);

  expect(groupFrom({ _tag: "Server", server: McpServerName.make("office"), folder: "a" })?.key).toBe("skill/office/*");
  expect([groupFrom({ _tag: "Own" }), groupFrom({ _tag: "BuiltIn" })]).toEqual([undefined, undefined]);
});

it("shows what nobody sees, and leaves alone how emoji and scripts are written", () => {
  const plain = "👩‍💻 ❤️ 1️⃣ می‌خواهم क्‍ष tab\tline\r\nend";
  expect(showHidden(plain)).toBe(plain);
  expect(showHidden("a\u200Bb\u202Ec\u{E0041}d\rx\uFE01")).toBe("a⟨U+200B⟩b⟨U+202E⟩c⟨U+E0041⟩d⟨U+000D⟩x⟨U+FE01⟩");
  expect(withoutHidden("ig\u200Dnore")).toBe("ig\u200Dnore");
  expect(showHidden("ig \u200Dnore")).toBe("ig ⟨U+200D⟩nore");
  expect(linesWithHidden("a\nb\u200B\nc\n\uFEFF")).toEqual([2, 4]);
});
