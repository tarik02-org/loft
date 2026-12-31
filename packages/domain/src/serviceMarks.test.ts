import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { ProviderMark } from "./Provider.ts";
import { usualMarkOf } from "./serviceMarks.ts";

it("knows a service by its address, and nothing by a name that only looks like it", () => {
  const marks = {
    "https://api.openai.com/v1": "GPT",
    "https://api.anthropic.com": "Anthropic",
    "https://openrouter.ai/api/v1": "OpenRouter",
    "https://my-team.openai.azure.com/openai": "Azure",
    "https://api.x.ai/v1": "Grok",
    "http://nas.local:11434/v1": null,
    "https://cpa.example.com": null,
    "https://openai.com.example.com": null,
    "https://notopenai.com": null,
    "no address": null,
  };
  expect(Object.fromEntries(Object.keys(marks).map((address) => [address, usualMarkOf(address)]))).toEqual(marks);
});

const fits = Schema.is(ProviderMark);
it("takes a drawing, one letter or two, or a PNG, and nothing that a page could run", () => {
  const letters = (written: string, hue = 10) => fits({ _tag: "Letters", letters: written, hue });
  expect([letters("C"), letters("Їж"), letters("👩‍💻"), letters("abc"), letters(""), letters("C", 360)]).toEqual([
    true,
    true,
    true,
    false,
    false,
    false,
  ]);
  const picture = (png: string) => fits({ _tag: "Picture", png });
  expect(picture("iVBORw0KGgoAAAANSUhEUg==")).toBe(true);
  expect(picture("PHN2ZyBvbmxvYWQ9ImFsZXJ0KDEpIi8+")).toBe(false);
  expect(picture('iVBORw0KGgoAAAA" onerror="alert(1)')).toBe(false);
  expect(picture(`iVBORw0KGgo${"A".repeat(64_000)}`)).toBe(false);
  expect(fits({ _tag: "Drawing", name: "OpenRouter" })).toBe(true);
});
