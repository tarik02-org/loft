import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import type { Page } from "playwright-core";

import type { Browser, NotShown } from "./adapters/NodeBrowser.ts";
import type { Shot, Theme } from "./shots.ts";
import { NOW } from "./stage/loft.ts";
import type { Told } from "./stage/loft.ts";

type On = <A>(run: (page: Page) => Promise<A>) => Effect.Effect<A, NotShown>;

/** So many pixels of a picture there are for one of a window; phones are seen from nearer. */
const DENSITY = 1.5;
const DENSITY_OF_PHONES = 2;
/** What a phone keeps for itself above and below: the page lies under it, and keeps clear of it. */
const INSETS = { top: 62, topMax: 62, bottom: 34, bottomMax: 34 };

class NeverStill extends Schema.TaggedError<NeverStill>()("NeverStill", { shot: Schema.String }) {}

/** As in Loft Desktop: where the buttons of the window are, the page hears by a standard of the web. */
const layButtons = (whose: "mac" | "windows") => {
  Object.defineProperty(navigator, "windowControlsOverlay", {
    value: Object.assign(new EventTarget(), {
      visible: true,
      getTitlebarAreaRect: () =>
        whose === "mac" ? new DOMRect(80, 0, innerWidth - 80, 36) : new DOMRect(0, 0, innerWidth - 138, 36),
    }),
  });
};

/** The page once it does not change any more: with its fonts, and with all that came in or went. */
const still = (on: On, name: string) => {
  const look = on((page) => page.screenshot({ animations: "disabled", caret: "hide" }));
  let last: Uint8Array = new Uint8Array();
  let same = 0;
  return look.pipe(
    Effect.tap((now) =>
      Effect.sync(() => {
        same = now.equals(last) ? same + 1 : 0;
        last = now;
      }),
    ),
    Effect.filterOrFail(
      () => same >= 3,
      () => new NeverStill({ shot: name }),
    ),
    Effect.retry({ while: ({ _tag }) => _tag === "NeverStill", schedule: Schedule.spaced("300 millis"), times: 60 }),
  );
};

/** One window of the app in both themes, each as a file of its own. */
export const takeShot = Effect.fnUntraced(function* (
  { browser, folder, told: { address, cookie, threads } }: { browser: Browser; folder: string; told: Told },
  shot: Shot,
) {
  const fs = yield* FileSystem.FileSystem;
  const { name, buttons, hasSidebar, before = [], after = [], isPhone = false } = shot;

  /** A page of the app as it is there for whoever comes back to it. */
  const open = Effect.fnUntraced(function* (theme: Theme) {
    const on = yield* browser.open({
      viewport: { width: shot.width, height: shot.height },
      deviceScaleFactor: ((isPhone ? DENSITY_OF_PHONES : DENSITY) * shot.shownAs) / shot.width,
      colorScheme: theme,
      locale: "en-US",
      timezoneId: "UTC",
      reducedMotion: "reduce",
      isMobile: isPhone,
      hasTouch: isPhone,
    });
    yield* on((page) => page.context().addCookies([{ ...cookie, url: address }]));
    // Timers go on, and only what is asked for the time hears of this one.
    yield* on((page) => page.clock.setFixedTime(NOW));
    if (isPhone) {
      const devtools = yield* on((page) => page.context().newCDPSession(page));
      yield* on(() => devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: INSETS }));
    }
    if (buttons !== undefined) {
      yield* on((page) => page.addInitScript(layButtons, buttons));
    }
    const path = shot.path ?? `/threads/${threads.get(shot.thread ?? "") ?? ""}`;
    yield* on((page) => page.goto(`${address}${path}`));
    if (hasSidebar !== undefined) {
      const wrong = hasSidebar ? /^Show the sidebar/ : /^Hide the sidebar/;
      yield* on((page) => page.getByRole("button", { name: /^(?:Show|Hide) the sidebar/ }).waitFor());
      if ((yield* on((page) => page.getByRole("button", { name: wrong }).count())) > 0) {
        yield* on((page) => page.getByRole("button", { name: wrong }).click());
      }
    }
    return on;
  });
  /** To see what was there instead. */
  const orShow = <A, E, R>(on: On, effect: Effect.Effect<A, E, R>) =>
    Effect.tapError(effect, () =>
      Effect.ignore(on((page) => page.screenshot({ path: `${folder}/${name}-failed.png` }))),
    );

  if (before.length > 0) {
    yield* Effect.gen(function* () {
      const on = yield* open("light");
      yield* orShow(on, Effect.forEach(before, on, { discard: true }));
      // The server has it by then.
      yield* still(on, name);
    }).pipe(Effect.scoped);
  }
  // Each theme is a page of its own that has just come, so that both are the same but for their colors.
  yield* Effect.forEach(
    shot.themes,
    Effect.fnUntraced(function* (theme) {
      const on = yield* open(theme);
      const taking = Effect.gen(function* () {
        yield* on((page) => page.getByText(shot.shows).first().waitFor());
        yield* Effect.forEach(after, on, { discard: true });
        // What was measured before the fonts had come is measured anew.
        const { width, height } = shot;
        yield* on((page) => page.evaluate(() => document.fonts.ready.then(() => undefined)));
        yield* on((page) => page.setViewportSize({ width: width + 40, height: height + 40 }));
        yield* still(on, name);
        yield* on((page) => page.setViewportSize({ width, height }));
        // Nothing is under the pointer.
        yield* on((page) => page.mouse.move(0, shot.height - 1));
        return yield* still(on, name);
      });
      yield* fs.writeFile(`${folder}/${name}-${theme}.png`, yield* orShow(on, taking));
      yield* Effect.logInfo(`${name}, ${theme}`);
    }, Effect.scoped),
    { discard: true },
  );
});

/** Runs in the page: the browser writes WebP itself, so nothing else has to. */
const toWebp = (png: string) => {
  const image = new Image();
  image.src = `data:image/png;base64,${png}`;
  return image
    .decode()
    .then(() => {
      const canvas = new OffscreenCanvas(image.width, image.height);
      canvas.getContext("2d")?.drawImage(image, 0, 0);
      return canvas.convertToBlob({ type: "image/webp", quality: 0.86 });
    })
    .then((blob) => blob.arrayBuffer())
    .then((bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join(""));
};

/** Runs in the page: puts the shots into the devices. A figure in both themes has all of it twice, one over the other. */
const fill = (shots: string) => {
  for (const figure of document.querySelectorAll<HTMLElement>("figure")) {
    const scene = document.createElement("div");
    scene.append(...figure.childNodes);
    const themes = figure.dataset["themes"]?.split(" ") ?? [];
    for (const theme of themes) {
      const layer = document.createElement("div");
      layer.className = `scene ${theme}`;
      layer.append(...scene.cloneNode(true).childNodes);
      for (const image of layer.querySelectorAll("img")) {
        image.src = `${shots}/${image.dataset["shot"] ?? ""}-${theme}.png`;
      }
      figure.append(layer);
    }
    if (themes.length > 1) {
      const edge = document.createElement("div");
      edge.className = "edge";
      figure.append(edge);
    }
  }
  return Promise.all([document.fonts.ready, ...Array.from(document.images, (image) => image.decode())]).then(
    () => undefined,
  );
};

/** Each figure of `frames.html` as a picture. */
export const frameShots = Effect.fnUntraced(function* ({
  browser,
  frames,
  shots,
  out,
}: {
  readonly browser: Browser;
  readonly frames: string;
  readonly shots: string;
  readonly out: string;
}) {
  const fs = yield* FileSystem.FileSystem;
  const on = yield* browser.open({ viewport: { width: 1800, height: 1400 }, deviceScaleFactor: DENSITY });
  yield* on((page) => page.goto(frames));
  yield* on((page) => page.evaluate(fill, shots));
  const names = yield* on((page) =>
    page.locator("figure").evaluateAll((figures) => figures.map((figure) => figure.id)),
  );
  for (const name of names) {
    const png = yield* on((page) => page.locator(`#${name}`).screenshot({ omitBackground: true }));
    const webp = yield* on((page) => page.evaluate(toWebp, png.toString("base64")));
    yield* fs.writeFile(`${out}/${name}.webp`, Buffer.from(webp, "hex"));
  }
}, Effect.scoped);

/** What an agent of the story draws: nothing in the container could do it for it. */
export const draw = Effect.fnUntraced(function* (browser: Browser, address: string) {
  const on = yield* browser.open({ viewport: { width: 760, height: 380 }, deviceScaleFactor: 2 });
  yield* on((page) => page.goto(address));
  yield* on((page) => page.evaluate(() => document.fonts.ready.then(() => undefined)));
  return yield* on((page) => page.locator("svg").screenshot());
}, Effect.scoped);
