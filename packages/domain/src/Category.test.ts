import { expect, it } from "@effect/vitest";

import { categoryOf } from "./Category.ts";

const silent = { isReadOnly: false, isDestructive: null };

it("goes by what a server says of its tool", () => {
  expect(categoryOf({ name: "list_issues", isReadOnly: true, isDestructive: null })).toBe("read");
  expect(categoryOf({ name: "close_issue", isReadOnly: false, isDestructive: true })).toBe("dangerous");
  expect(categoryOf({ name: "create_issue", isReadOnly: false, isDestructive: false })).toBe("write");
});

it("takes what says nothing for writing, unless its name says that it takes away", () => {
  expect(categoryOf({ name: "create_issue", ...silent })).toBe("write");
  for (const name of ["delete_issue", "issues.remove", "dropTable", "HTTPDelete", "wipe-disk", "DESTROY", "purge2"]) {
    expect([name, categoryOf({ name, ...silent })]).toEqual([name, "dangerous"]);
  }
  for (const name of ["list_deleted", "dropdown_set", "undelete", "removed_items"]) {
    expect([name, categoryOf({ name, ...silent })]).toEqual([name, "write"]);
  }
});

it("believes a server more than the name of its tool", () => {
  expect(categoryOf({ name: "delete_draft", isReadOnly: false, isDestructive: false })).toBe("write");
  expect(categoryOf({ name: "preview_delete", isReadOnly: true, isDestructive: null })).toBe("read");
});
