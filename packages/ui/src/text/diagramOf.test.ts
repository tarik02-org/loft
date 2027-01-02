import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { diagramOf, prepare } from "#/text/diagramOf.ts";
import { addressOf, colorsOf, pictureOf } from "#/text/diagramPicture.ts";

const ROOM = { width: 640, size: 14 };
const drawn = (source: string, room = ROOM) =>
  Effect.tryPromise(() => prepare(source).then(() => diagramOf(source, room)));

const HOSTILE: Readonly<Record<string, string>> = {
  "presses and links": [
    "flowchart LR",
    "  a[One] --> b[Two]",
    '  click a call alert("x")',
    '  click b href "javascript:alert(1)" "Tip"',
    '  click a "https://evil.example/" _blank',
  ].join("\n"),
  "labels of HTML": [
    "flowchart LR",
    '  a["<img src=https://evil.example/a.png onerror=alert(1)>"] --> b["<script>alert(1)</script>"]',
    '  b --> c["<iframe src=https://evil.example/></iframe><style>body{display:none}</style>"]',
  ].join("\n"),
  "a directive": [
    '%%{init: {"securityLevel": "loose", "htmlLabels": true, "themeCSS": "body{display:none} *{background:url(https://evil.example/)}", "fontFamily": "x;}body{display:none}", "themeVariables": {"primaryColor": "red;}body{display:none}"}}}%%',
    "flowchart LR",
    "  a[One] --> b[Two]",
  ].join("\n"),
  "pictures from outside": [
    "flowchart LR",
    '  a@{ img: "https://evil.example/a.png", label: "One", w: 60, h: 60 }',
    '  b["![x](https://evil.example/b.png)"]',
    "  a --> b",
  ].join("\n"),
  "links of a sequence": [
    "sequenceDiagram",
    "  participant A",
    "  link A: Board @ javascript:alert(1)",
    '  links A: {"Site": "https://evil.example/"}',
    "  A->>A: Hello",
  ].join("\n"),
};

it.effect.each(Object.entries(HOSTILE))("draws nothing that could act or load: %s", ([, source]) =>
  Effect.gen(function* () {
    const { svg } = yield* drawn(source);
    // What is written in it is there as words.
    const tags = [...svg.matchAll(/<[^>]*>/g)].map(([tag]) => tag);
    expect(tags.length).toBeGreaterThan(3);
    for (const tag of tags) {
      expect(tag).not.toMatch(/^<\/?(?:script|a|image|img|iframe|foreignObject|use|animate|set)\b/i);
      expect(tag).not.toMatch(/\s(?:on\w+|href|xlink:href|src)=/i);
      expect(tag).not.toMatch(/evil\.example|javascript:|display:none/i);
    }
    expect(svg.replaceAll(/<(?!style)[^>]*>[^<]*/g, "")).not.toMatch(/evil\.example|display:none/);
  }),
);

it.effect("is one picture, whatever is in its words", () =>
  Effect.gen(function* () {
    const one = yield* drawn('flowchart LR\n  a["]]></style></svg><script>1</script>"] --> b[Берег 🌊]');
    const address = addressOf(
      pictureOf(
        one,
        colorsOf((name) => `color(${name})`),
      ),
    );
    expect(address).toMatch(/^data:image\/svg\+xml;base64,[\w+/=]+$/);
    const picture = new TextDecoder().decode(
      Uint8Array.from(atob(address.split(",")[1] ?? ""), (sign) => sign.charCodeAt(0)),
    );
    expect(picture).toContain("Берег 🌊");
    expect(picture).not.toContain("<script>");
    expect(picture).toContain("--pele-fg:color(--foreground);");
  }),
);

it.effect("refuses what is none, or too large", () =>
  Effect.gen(function* () {
    const many = Array.from({ length: 6000 }, (_, n) => `a${n}-->b`).join("\n");
    for (const source of ["flowchart TB\n  (((", "tides at noon", `flowchart TB\n${many}`]) {
      const { cause } = yield* Effect.flip(drawn(source));
      expect(cause).toMatchObject({ name: "PeleError" });
    }
  }),
);

it.effect("arranges a wide one anew for a phone", () =>
  Effect.gen(function* () {
    const source =
      "sequenceDiagram\n  Keeper->>Harbour: shut the gate before the water is higher than the wall\n  Harbour->>Town: tell everybody that it is shut";
    expect((yield* drawn(source)).width).toBeGreaterThan(400);
    expect((yield* drawn(source, { ...ROOM, width: 300 })).width).toBeLessThan(360);
  }),
);
