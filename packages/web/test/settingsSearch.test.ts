import { SearchIcon } from "lucide-react";
import { expect, it } from "vite-plus/test";

import { findSettings } from "@loft/client/search/settingsSearch";
import type { SettingsEntry } from "../src/components/search/settingsEntry.ts";

const entry = (kind: SettingsEntry["kind"], title: string, place: string, words = ""): SettingsEntry => ({
  id: `${place} ${title}`,
  kind,
  page: "general",
  icon: SearchIcon,
  title,
  place,
  words,
});
const entries = [
  entry("page", "Keychain", "Tools", "secrets credentials tokens"),
  entry("part", "API tokens", "Security", "bearer script"),
  entry("page", "Providers", "Agents", "models price gateway"),
  entry("thing", "Claude Opus 5.6", "Providers · gateway", "claude-opus-5-6"),
  entry("thing", "gateway", "Providers", "https://gateway.example"),
  entry("thing", "npm-token", "Keychain", "Publishes packages"),
  entry("thing", "Припливи", "Projects"),
];
const found = (query: string) => findSettings(entries, query).map(({ title }) => title);

it("finds nothing before somebody writes", () => {
  expect(found("")).toEqual([]);
  expect(found("   ")).toEqual([]);
});

it("finds by other words than the title", () => {
  expect(found("price")).toEqual(["Providers"]);
  expect(found("bearer")).toEqual(["API tokens"]);
});

it("puts what is called so before what only speaks of it", () => {
  expect(found("gateway")).toEqual(["gateway", "Providers"]);
  expect(found("token")).toEqual(["API tokens", "npm-token", "Keychain"]);
});

it("finds a thing by its name together with its page, but not all things for the name of the page", () => {
  expect(found("keychain npm")).toEqual(["npm-token"]);
  expect(found("providers")).toEqual(["Providers"]);
  expect(found("gateway opus")).toEqual(["Claude Opus 5.6"]);
});

it("needs all words, in any order and any case, also in other scripts", () => {
  expect(found("OPUS claude")).toEqual(["Claude Opus 5.6"]);
  expect(found("claude price")).toEqual([]);
  expect(found("приПЛИВИ")).toEqual(["Припливи"]);
});
