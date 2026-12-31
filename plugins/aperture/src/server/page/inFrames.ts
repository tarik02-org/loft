import type { FieldsInput, FieldsSeen } from "../fields.ts";

// What Aperture runs beside a page, to drive it: `page` is that of Playwright. It is not called here: its text is run there,
// so it can use nothing from outside of itself.

type Fields = (page: Element, input: FieldsInput) => FieldsSeen;
interface Locator {
  readonly evaluate: (run: Fields, input: FieldsInput) => Promise<FieldsSeen>;
  readonly count: () => Promise<number>;
  readonly nth: (index: number) => Locator;
  readonly isVisible: () => Promise<boolean>;
}
interface Page {
  readonly locator: (selector: string) => Locator;
  readonly frameLocator: (selector: string) => { readonly locator: (selector: string) => Locator };
}
export interface Within extends FieldsInput {
  /** Which frame of the page it is, or `null` for the page itself. Without it, the first that has a field. */
  readonly frame?: number | null;
}

/** Looks at the fields of a page, or fills them in. Many a site has its form in a frame. */
export async function inFrames(page: Page, fields: Fields, { frame, ...input }: Within) {
  const at = async (index: number | null) => {
    const root = index === null ? page : page.frameLocator(`iframe >> nth=${index}`);
    return { ...(await root.locator("html").evaluate(fields, input)), frame: index };
  };
  if (frame !== undefined) {
    return at(frame);
  }
  const top = await at(null);
  const has = (seen: FieldsSeen) => seen.username || seen.password || seen.code;
  const frames = page.locator("iframe");
  const count = has(top) ? 0 : Math.min(await frames.count(), 10);
  for (let index = 0; index < count; index += 1) {
    const seen = (await frames.nth(index).isVisible()) ? await at(index).catch(() => undefined) : undefined;
    if (seen !== undefined && has(seen)) {
      return seen;
    }
  }
  return top;
}
