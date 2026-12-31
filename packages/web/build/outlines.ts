import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import type { Plugin } from "vite-plus";

// Draws the first screen into the page itself: grounds, frames, and a bar for each line of words, where the app has them.
// They stand there with the first bytes, before any script, style sheet or font. `page/kind.ts` says which one is shown,
// and `page/plan.ts` puts in its place what this person had there last.

const LOOK = `
#loft-plan{--ink:var(--foreground,oklch(20% .01 196));--paper:var(--background,oklch(98.5% .006 196));--draw:var(--primary,oklch(53% .11 165));position:fixed;inset:0;z-index:900;overflow:hidden;pointer-events:none}
[data-dark] #loft-plan{--ink:var(--foreground,oklch(94% .005 196));--paper:var(--background,oklch(12% .012 196));--draw:var(--primary,oklch(60% .11 165))}
#loft-plan div{position:absolute;inset:0}
#loft-plan svg{position:absolute;width:100%;height:100%;fill:var(--paper)}
#loft-plan :is(i,u,s){position:absolute;box-sizing:border-box}
#loft-plan i{height:9px;border-radius:3px;background:var(--ink);opacity:.1}
#loft-plan u{border:1px solid color-mix(in oklab,var(--ink) 12%,transparent);border-radius:2px}
#loft-plan s{background:color-mix(in oklab,var(--ink) 5%,transparent);border-radius:2px}
#loft-plan .round{border-radius:99px}
#loft-plan .here{background:color-mix(in oklab,var(--draw) 14%,transparent)}
#loft-plan .act{background:var(--draw)}
#loft-plan .low{-webkit-mask:linear-gradient(#000 55%,transparent 92%);mask:linear-gradient(#000 55%,transparent 92%)}
#loft-plan .phone{inset:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}
#loft-plan .page{left:var(--side,279px)}
#loft-plan .side{right:auto;width:var(--side,279px);background:var(--sidebar,oklch(97.1% .006 196));border-right:1px solid color-mix(in oklab,var(--ink) 8%,transparent)}
[data-dark] #loft-plan .side{background:var(--sidebar,oklch(14% .012 196))}
#loft-plan [data-of]{display:none}
`;

/** Below 0 from the other side: from the right, or from the foot. */
const place = (from: string, to: string, at: number | string) =>
  typeof at === "string" ? `${from}:${at}` : at < 0 ? `${to}:${-at}px` : `${from}:${at}px`;
/** `x` and `y` below 0 are from the other side, and so is a width: how far it stays away from there. */
const one =
  (tag: "i" | "s" | "u") =>
  (x: number | string, y: number | string, width: number | string, height?: number, name?: string): string => {
    const style = [
      place("left", "right", x),
      place("top", "bottom", y),
      typeof width === "string" ? `width:${width}` : width < 0 ? `right:${-width}px` : `width:${width}px`,
      ...(height === undefined ? [] : [`height:${height}px`]),
    ];
    return `<${tag}${name === undefined ? "" : ` class="${name}"`} style="${style.join(";")}"></${tag}>`;
  };
/** Words. */
const bar = one("i");
/** Something with a frame. */
const box = one("u");
/** Something with a ground. */
const ground = one("s");
const words = (...bars: ReadonlyArray<string>) => `<div class="breathes low">${bars.join("")}</div>`;
const lines = (x: number | string, y: number, step: number, widths: ReadonlyArray<number | string>) =>
  widths.map((width, n) => bar(x, y + n * step, width)).join("");

/** The pages at the foot of a phone, and the button for a new thread. */
const pagesInBar = (here: number) =>
  [
    box(16, -16, -92, 56),
    ground(`calc(21px + (100% - 118px) / 4 * ${here})`, -21, "calc((100% - 118px) / 4)", 46, "here"),
    ground(-16, -16, 56, 56, "act round"),
  ].join("");
const back = box(4, 6, 40, 40, "round");

const PHONE = {
  list: [
    ground(-12, 10, 44, 44, "round"),
    ground(16, 68, 100, 36),
    ground(124, 68, 87, 36),
    words(
      bar(16, 24, 99, 15),
      bar(16, 128, 35, 7),
      ...[46, 144, 83, 119, 81, 104, 62, 132, 90].map((width, n) =>
        [
          bar(18, 162 + n * 56, 7, 7, "round"),
          bar(44, 161 + n * 56, width),
          bar(46, 181 + n * 56, 9),
          bar(-16, 162 + n * 56, 26, 7),
        ].join(""),
      ),
    ),
    pagesInBar(0),
  ],
  thread: [
    back,
    box(-8, 6, 128, 40),
    words(
      bar(52, 14, "calc(100% - 252px)"),
      bar(52, 32, 83, 7),
      ground("23%", 68, -20, 160),
      lines("26%", 88, 23, ["58%", "64%", "61%", "66%", "40%"]),
      lines(22, 270, 23, ["82%", "78%", "84%", "52%"]),
      lines(22, 385, 23, ["70%", "80%", "34%"]),
      ground(20, 474, -20, 92),
      lines(36, 494, 23, ["22%", "68%", "50%"]),
      lines(22, 596, 23, ["76%", "44%"]),
    ),
    box(12, -8, -12, 44),
    bar(52, -26, 44),
    ground(-16, -14, 32, 32, "round"),
  ],
  settings: [
    ground(8, 74, -8, 40),
    words(
      bar(16, 24, 102, 15),
      bar(40, 90, 96),
      ...(
        [
          [142, [61, 103]],
          [276, [58, 89, 96]],
          [459, [54, 41, 47, 61]],
          [693, [53, 43]],
        ] as const
      ).map(([y, widths], group) =>
        [
          ...(group === 0 ? [] : [bar(18, y - 33, 40, 7)]),
          ...widths.map((width, n) => bar(19, y + 1 + n * 50, 18, 18) + bar(52, y + 5 + n * 50, width)),
        ].join(""),
      ),
    ),
    pagesInBar(3),
  ],
  page: [
    back,
    ground(0, 52, -0.01, 1),
    words(
      bar(48, 21, 84),
      ...[80, 250, 420].map((y, n) =>
        [
          bar(20, y, 60, 8),
          lines(20, y + 26, 20, ["70%", "46%"]),
          bar(20, y + 88, [120, 170, 96][n] ?? 0),
          bar(-20, y + 84, 44, 18),
        ].join(""),
      ),
    ),
  ],
};

const SIDEBAR = `<div class="side">${words(
  bar(80, 13, 32, 11),
  ...[29, 45, 54, 90].map((width, n) => bar(18, 44 + n * 29.7, 14, 14) + bar(41, 46 + n * 29.7, width)),
  bar(17, 178, 30, 7),
  ...[45, 126, 73, 104, 71, 73, 92, 58].map((width, n) => bar(34, 200 + n * 28, width) + bar(-17, 202 + n * 28, 20, 6)),
)}${bar(18, -14, 14, 14)}${bar(41, -17, 55)}</div>`;
/** So wide, and in the middle of the page. */
const column = (width: number, all: ReadonlyArray<string>) =>
  `<div style="margin:0 auto;width:min(${width}px,100% - 48px)">${all.join("")}</div>`;

const WIDE = {
  // Where a thread is begun.
  start: [
    column(804, [
      `<div class="breathes" style="top:calc(50% - 137px)">${bar("calc(50% - 105px)", 0, 210, 15)}</div>`,
      `<div style="top:calc(50% - 82px)">${box(0, 0, -0.01, 96)}${ground(-13, 59, 28, 28, "round")}${bar(14, 106, 81, 7)}${bar(125, 106, 90, 7)}${bar(260, 106, 60, 7)}${bar(-13, 106, 52, 7)}</div>`,
    ]),
  ],
  thread: [
    ground(0, 36, -0.01, 1),
    `<div class="breathes">${bar(34, 13, 140)}</div>`,
    `<div style="top:37px">${column(562, [
      words(
        ground("21%", 14, -6, 212),
        lines("23%", 34, 23, ["72%", "66%", "52%"]),
        lines("26%", 118, 26, ["33%", "46%"]),
        lines(10, 280, 23, ["94%", "96%", "87%", "38%"]),
        lines(28, 388, 27, ["33%", "46%"]),
        ground(10, 440, -10, 74),
        bar(24, 470, "70%"),
        lines(10, 536, 23, ["65%", "38%"]),
      ),
      box(0, -38, -0.01, 102),
      bar(15, -118, 44),
      ground(-8, -46, 28, 28, "round"),
      bar(28, -17, 81, 7),
      bar(157, -17, 60, 7),
      bar(281, -17, 49, 7),
    ])}</div>`,
  ],
  page: [
    ground(0, 41, -0.01, 1),
    `<div class="breathes">${bar(14, 16, 90)}</div>`,
    column(702, [
      words(
        ...[66, 204, 453].map((y, n) =>
          [
            bar(14, y, [103, 61, 95][n] ?? 0, 10),
            bar(-14, y - 5, 50, 21),
            box(0, y + 32, -0.01, [62, 186, 62][n] ?? 0),
            ...Array.from({ length: [1, 3, 1][n] ?? 0 }, (_, row) =>
              [
                bar(15, y + 46 + row * 62, 14, 14),
                bar(43, y + 48 + row * 62, [210, 203, 218][row] ?? 0),
                bar(43, y + 68 + row * 62, 60, 7),
              ].join(""),
            ),
          ].join(""),
        ),
      ),
    ]),
  ],
};

/** In the middle of the window: `height` is that of all of it. */
const signIn = (width: number, height: number, all: ReadonlyArray<string>) =>
  `<div style="margin:auto;width:min(${width}px,100% - 32px);height:${height}px">${all.join("")}</div>`;
const SIGN_IN = {
  phone: signIn(320, 158, [
    box(0, 73, -0.01, 36),
    ground(0, 122, -0.01, 36, "act"),
    `<div class="breathes">${bar(0, 6, 122, 12)}${bar(0, 50, 73)}</div>`,
  ]),
  wide: signIn(280, 132, [
    box(0, 62, -0.01, 28),
    ground(0, 104, -0.01, 28, "act"),
    `<div class="breathes">${bar(0, 6, 122, 11)}${bar(0, 45, 64, 8)}</div>`,
  ]),
};

const drawn = {
  phone: { ...PHONE, "sign-in": [SIGN_IN.phone] },
  wide: { ...WIDE, "sign-in": [SIGN_IN.wide] },
};
const pages = Object.entries(drawn).flatMap(([size, kinds]) =>
  Object.entries(kinds).map(([kind, all]) => ({
    name: `${size} ${kind}`,
    html: `<div data-of="${size} ${kind}" class="${kind === "sign-in" ? "all" : size === "phone" ? "phone" : "page"}">${all.join("")}</div>`,
  })),
);
/** Beside each page of a wide window but the one to sign in on. */
const BESIDE = '[data-page^=wide]:not([data-page="wide sign-in"]) #loft-plan [data-of=side]';
const STYLE = `${LOOK}${[BESIDE, ...pages.map(({ name }) => `[data-page="${name}"] #loft-plan [data-of="${name}"]`)].join(",")}{display:block}`;
/**
 * What all of it lies on. Browsers hold their first picture of a page back for a while until it has content, and plain
 * boxes are none to them: a drawing is.
 */
const PAPER = '<svg aria-hidden="true"><rect width="100%" height="100%"/></svg>';
const MARKUP = `${PAPER}<div data-of="side" class="around">${SIDEBAR}</div>${pages.map(({ html }) => html).join("")}`;

/** Puts all outlines into the page, with how they move. */
export const outlines = (): Plugin => ({
  name: "loft:outlines",
  transformIndexHtml: {
    order: "pre",
    handler: (html) =>
      Effect.gen(function* () {
        const [fs, path] = [yield* FileSystem.FileSystem, yield* Path.Path];
        const sheet = yield* path.fromFileUrl(new URL("../../ui/src/styles/breathing.css", import.meta.url));
        const moves = yield* fs.readFileString(sheet);
        const style = `${STYLE}${moves.replaceAll(/\/\*[^]*?\*\//g, "")}`.replaceAll(/\s*\n\s*/g, "");
        return html
          .replace("</title>", `</title><style>${style}</style>`)
          .replace("<!-- outlines -->", `<div id="loft-plan" role="status" aria-label="Loading">${MARKUP}</div>`);
      }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise),
  },
});
