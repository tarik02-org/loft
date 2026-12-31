import { EnvironmentId } from "@loft/domain/Environment";
import { RepositoryId } from "@loft/domain/Repository";
import { describe, expect, it } from "vite-plus/test";

import { isMarkdown, linkedFrom, pathFrom, slugsOf, toldFrom } from "#/files/markdownFiles.ts";

const REPOSITORY = {
  at: { _tag: "Repository" as const, repositoryId: RepositoryId.make("tides") },
  folder: "/srv/tides",
  environment: "studio",
};
const HOME = {
  at: { _tag: "Environment" as const, environmentId: EnvironmentId.make("studio") },
  folder: "~",
  environment: "studio",
};
const SHARED = { at: null, folder: "/workspace", environment: undefined };

const from = (name: string) => pathFrom("docs/guide/start.md", REPOSITORY, name);
const linked = (path: string, name: string) =>
  linkedFrom({ place: REPOSITORY.at, path }, REPOSITORY, { name, line: 3 });

it("knows Markdown by how a file is called", () => {
  expect(["a.md", "docs/B.MDX", "a.markdown", "md", "a.md.txt"].filter(isMarkdown)).toEqual([
    "a.md",
    "docs/B.MDX",
    "a.markdown",
  ]);
});

describe("a path in the text of a file", () => {
  it("goes from the folder of the file, and with a slash from the top of its place", () => {
    expect(from("next.md")).toBe("docs/guide/next.md");
    expect(from("./img/a.png")).toBe("docs/guide/img/a.png");
    expect(from("../../README.md")).toBe("README.md");
    expect(from("/README.md")).toBe("README.md");
    expect(from("/srv/tides/src/main.ts")).toBe("src/main.ts");
    expect(pathFrom("/workspace/notes/a.md", SHARED, "../b.png")).toBe("/workspace/b.png");
  });

  it("does not lead out of the place", () => {
    expect(pathFrom("docs/a.md", REPOSITORY, "../../secret.png")).toBeUndefined();
    expect(pathFrom("a.md", REPOSITORY, "docs/../../secret.png")).toBeUndefined();
    expect(pathFrom("notes/a.md", HOME, "/etc/hosts.png")).toBeUndefined();
    expect(pathFrom("a.md", REPOSITORY, ".")).toBeUndefined();
  });

  it("is told whole to whoever opens the file, with where that is", () => {
    expect(linked("docs/a.md", "b.md")).toEqual({ at: "studio", name: "/srv/tides/docs/b.md", line: 3 });
    expect(linked("docs/a.md", "../../b.md")).toEqual({ at: "studio", name: "../../b.md", line: 3 });
    expect(linkedFrom({ place: HOME.at, path: "notes/a.md" }, HOME, { name: "b.md" })).toEqual({
      at: "studio",
      name: "~/notes/b.md",
    });
    expect(linkedFrom({ place: null, path: "/workspace/a.md" }, SHARED, { name: "b.md" })).toEqual({
      at: "workspace",
      name: "/workspace/b.md",
    });
  });

  it("is looked for in the folder of the file where it is only named", () => {
    expect(toldFrom("docs/a.md", REPOSITORY)).toEqual({ at: "studio", from: "/srv/tides/docs" });
    expect(toldFrom("a.md", REPOSITORY)).toEqual({ at: "studio", from: "/srv/tides" });
    expect(toldFrom("/workspace/notes/a.md", SHARED)).toEqual({ at: "workspace", from: "/workspace/notes" });
  });
});

it("calls headings as GitHub does, also those that are there twice", () => {
  expect(slugsOf(["Getting started!", "Що нового", "A & B", "Setup", "Setup", "Setup-1", "`foo_bar`"])).toEqual([
    "getting-started",
    "що-нового",
    "a--b",
    "setup",
    "setup-1",
    "setup-1-1",
    "foo_bar",
  ]);
});
