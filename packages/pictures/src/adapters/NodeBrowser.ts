import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { chromium } from "playwright-core";
import type { BrowserContextOptions, Page } from "playwright-core";

/** A page is not as it should be, or not in time. */
export class NotShown extends Schema.TaggedError<NotShown>()("NotShown", { cause: Schema.Defect() }) {}

const LONGEST = 15_000;

/** One headless browser, until the scope closes. */
export const makeBrowser = Effect.fn("makeBrowser")(function* () {
  const browser = yield* Effect.acquireRelease(
    // Letters have the same edges on each machine.
    Effect.promise(() => chromium.launch({ args: ["--font-render-hinting=none", "--disable-lcd-text"] })),
    (one) => Effect.promise(() => one.close()),
  );
  return {
    /** A page of its own, as nobody has seen it yet, until the scope closes. Answers with what does something in it. */
    open: Effect.fnUntraced(function* (options: BrowserContextOptions) {
      const context = yield* Effect.acquireRelease(
        Effect.promise(() => browser.newContext(options)),
        (one) => Effect.promise(() => one.close()),
      );
      context.setDefaultTimeout(LONGEST);
      const page = yield* Effect.promise(() => context.newPage());
      return <A>(run: (page: Page) => Promise<A>) =>
        Effect.tryPromise({ try: () => run(page), catch: (cause) => new NotShown({ cause }) });
    }),
  };
});
export type Browser = Effect.Success<ReturnType<typeof makeBrowser>>;
