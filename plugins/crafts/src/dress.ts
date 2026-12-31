import { COLORS } from "./colors.ts";

type Mode = "light" | "dark";
/** The custom properties of a page, by day and by night. */
export type Looks = Readonly<Record<Mode, Readonly<Record<string, string>>>>;

const said = (properties: Looks, mode: Mode): string =>
  [
    `color-scheme: ${mode}`,
    ...COLORS.flatMap((name) => (properties[mode][name] === undefined ? [] : [`${name}: ${properties[mode][name]}`])),
  ].join("; ");

// Whatever the page says itself counts for more, also by the name of an element alone.
const USUAL = ":where(html) { background: var(--background); color: var(--foreground); font-family: var(--font-sans) }";

/** The style sheet that a page finds here: in one mode. */
export const dressIn = (properties: Looks, mode: Mode): string =>
  `:where(:root) { ${said(properties, mode)} }\n${USUAL}`;

/** The page as a file of its own, which looks as the system of whoever opens it. */
export const asFile = (page: string, properties: Looks): string =>
  `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<style>
:where(:root) { ${said(properties, "light")} }
@media (prefers-color-scheme: dark) { :where(:root) { ${said(properties, "dark")} } }
${USUAL}
</style>
${page}`;
