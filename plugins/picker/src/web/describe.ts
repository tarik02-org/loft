import { hideEvident } from "@loft/domain/evidentSecret";
import type { Capture } from "@loft/plugin/client/Capture";
import * as Excerpt from "@loft/utils/Excerpt";
import { finder } from "@medv/finder";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { componentsAround } from "./components.ts";
import type { Component, Props } from "./components.ts";
import { FIELD, isWritten } from "./fields.ts";
import type { Place, Places } from "./places.ts";
import { OVERLAY, shoot } from "./shoot.ts";
import { snapshotOf, spokenOf } from "./snapshot.ts";

const MOST_COMPONENTS = 12;
const LONGEST_PROP = 80;
const LONGEST_ATTRIBUTE = 400;
const LONGEST_HTML = 4000;

/** Those that a look at the element does not tell. The rest has the picture. */
const STYLES = [
  "display",
  "position",
  "flex-direction",
  "align-items",
  "justify-content",
  "grid-template-columns",
  "gap",
  "margin",
  "padding",
  "overflow",
  "z-index",
  "color",
  "background-color",
  "border",
  "border-radius",
  "box-shadow",
  "opacity",
  "font",
];
const UNSAID = /^(?:none|normal|auto|visible|static|row|0px|1|rgba\(0, 0, 0, 0\)|0px [a-z]+ .*)$/;
/** Tailwind has a place for each kind of shadow, also for those that are not there. */
const NO_SHADOW = /rgba\(0, 0, 0, 0\)(?: 0px){4}(?:, )?/g;

/**
 * The texts that are told: what something is called, and how it looks. A password may be in any other, such as in the
 * `text` of a button that copies it.
 */
const TOLD =
  /^(?:id|\w+Id|name|title|label|placeholder|variant|size|kind|type|tone|role|side|align|section|plugin|agent)$/;

/** Hidden before it is cut: of half a token nobody can tell what it is. */
const cut = (text: string, longest: number): string => Excerpt.start(hideEvident(text), longest);

const isThing = (value: unknown): value is { readonly id: string } =>
  typeof value === "object" && value !== null && "id" in value && typeof value.id === "string";

function propIn(name: string, value: unknown): ReadonlyArray<string> {
  if (typeof value === "string") {
    return TOLD.test(name) ? [`${name}="${cut(Excerpt.line(value), LONGEST_PROP)}"`] : [];
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return [value === true ? name : `${name}={${value}}`];
  }
  // A thread or a project is found again by its ID.
  return isThing(value) ? [`${name}={{ id: "${cut(value.id, LONGEST_PROP)}" }}`] : [];
}
const propsOf = (props: Props): string =>
  Object.entries(props)
    .flatMap(([name, value]) => propIn(name, value))
    .map((prop) => ` ${prop}`)
    .join("");

interface Named {
  readonly name: string;
  readonly place: Place | undefined;
  readonly props: Props;
}

/** Those of Loft. A page that is not built has the names of all, and no places. */
const namedAround = Effect.fnUntraced(function* (
  components: ReadonlyArray<Component>,
  { placeOf }: Places,
  most: number,
) {
  const named = new Array<Named>();
  for (const { code, props } of components) {
    const place = yield* placeOf(code);
    if (place !== undefined) {
      named.push({ name: place.name ?? "Anonymous", place, props });
    }
    if (named.length === most) {
      return named;
    }
  }
  return named.length > 0
    ? named
    : components
        .flatMap(({ code: { name }, props }) => (name === "" ? [] : [{ name, place: undefined, props }]))
        .slice(0, most);
});

const lineOf = ({ name, place, props }: Named): string =>
  `<${name}${propsOf(props)}>${place === undefined ? "" : ` at ${place.file}:${place.line}`}`;

/** Its HTML without what is drawn in it, what the picker shows, and what is written in fields. */
function htmlOf(element: Element): string {
  const copy = document.createElement("div");
  copy.append(element.cloneNode(true));
  for (const one of copy.querySelectorAll(`[${OVERLAY}], script, style`)) {
    one.remove();
  }
  for (const drawing of copy.querySelectorAll("svg")) {
    drawing.replaceChildren();
  }
  for (const field of copy.querySelectorAll(FIELD)) {
    field.removeAttribute("value");
    field.replaceChildren();
  }
  if (isWritten(element)) {
    copy.firstElementChild?.replaceChildren();
  }
  for (const one of copy.querySelectorAll("*")) {
    for (const { name, value } of one.attributes) {
      one.setAttribute(name, cut(value, LONGEST_ATTRIBUTE));
    }
  }
  return Excerpt.counted(hideEvident(copy.innerHTML), LONGEST_HTML);
}

const stylesOf = (element: Element): string => {
  const all = getComputedStyle(element);
  return STYLES.map((name) => [name, all.getPropertyValue(name).replaceAll(NO_SHADOW, "")] as const)
    .filter(([, value]) => value !== "" && !UNSAID.test(value))
    .map(([name, value]) => `${name}: ${value};`)
    .join("\n");
};

/** React's IDs are others each time. */
const isName = (name: string): boolean => /^[a-z][a-z-]*$/i.test(name);

const pathTo = (element: Element): string => {
  const root = element.getRootNode();
  const own = finder(element, {
    // SAFETY: it only looks for elements in there, which a shadow can do as well.
    root: root instanceof ShadowRoot ? (root as unknown as Element) : document.body,
    idName: isName,
    className: () => false,
    attr: (name, value) =>
      ["aria-label", "role", "name", "type", "href"].includes(name) || (name.startsWith("data-") && isName(value)),
  });
  return root instanceof ShadowRoot ? `${pathTo(root.host)} >>> ${own}` : own;
};

/** No selector leads to the element alone. */
class NotSelected extends Schema.TaggedError<NotSelected>()("NotSelected", { cause: Schema.Defect() }) {}

/** Without a selector an agent still has the rest. */
const selectorOf = (element: Element) =>
  Effect.try({ try: () => pathTo(element), catch: (cause) => new NotSelected({ cause }) }).pipe(
    Effect.catchTag("NotSelected", (error) =>
      Effect.as(Effect.logWarning("An element has no selector", { error }), undefined),
    ),
  );

/** What this page was built from, for whoever looks into the code: `packages/web/build/about.ts`. Nothing in development. */
const commitOf = (page: Document): string | undefined =>
  page.querySelector("meta[name=loft-commit]")?.getAttribute("content") ?? undefined;

const round = (length: number): number => Math.round(length * 10) / 10;

function boxOf(element: Element): string {
  const { x, y, width, height } = element.getBoundingClientRect();
  const theme = document.documentElement.classList.contains("dark") ? "dark" : "light";
  return [
    `${round(width)} × ${round(height)} at ${round(x)}, ${round(y)}`,
    `window ${window.innerWidth} × ${window.innerHeight} at ${window.devicePixelRatio}x`,
    theme,
  ].join("; ");
}

const section = (title: string, text: string): ReadonlyArray<string> => (text === "" ? [] : [`${title}:\n${text}`]);

/** Without a picture an agent still has the rest. */
const drawn = (element: Element) =>
  shoot(element).pipe(
    Effect.catchTag("NotDrawn", (error) =>
      Effect.as(Effect.logWarning("An element could not be drawn", { error }), undefined),
    ),
  );

/** What the element is called in the code: by the component that draws it. */
export const nameOf = Effect.fnUntraced(function* (element: Element, places: Places) {
  const drawing = componentsAround(element).filter(({ isWrapper }) => !isWrapper);
  const [nearest] = yield* namedAround(drawing, places, 1);
  return nearest?.name;
});

/** An element as an agent needs it to find its code and see what is wrong with it. */
export const describe = Effect.fnUntraced(function* (element: Element, places: Places) {
  // It may change or go while the rest is on its way.
  const selector = yield* selectorOf(element);
  const [spoken, box, commit] = [spokenOf(element), boxOf(element), commitOf(document)];
  const [snapshot, styles, html] = [snapshotOf(element), stylesOf(element), htmlOf(element)];
  const components = componentsAround(element);
  const url = window.location.href;
  const [picture, name, named] = yield* Effect.all(
    [drawn(element), nameOf(element, places), namedAround(components, places, MOST_COMPONENTS)],
    { concurrency: "unbounded" },
  );
  const text = [
    `A part of the Loft app itself, ${spoken}, that the person has pointed at.`,
    ...section("Components of Loft around it, the innermost first", named.map(lineOf).join("\n")),
    ...section(
      "About it",
      [
        ...(selector === undefined ? [] : [`selector: ${selector}`]),
        `box: ${box}`,
        ...(commit === undefined ? [] : [`app built from commit: ${commit}`]),
        `browser: ${navigator.userAgent}`,
      ].join("\n"),
    ),
    ...section("Accessibility snapshot", snapshot),
    ...section("Computed styles", styles),
    ...section("HTML", html),
  ].join("\n\n");
  return {
    title: hideEvident(name === undefined ? spoken : `${name}: ${spoken}`),
    url,
    text: hideEvident(text),
    files: picture === undefined ? [] : [{ name: "element.png", type: "image/png", bytes: picture }],
  } satisfies Capture;
});
