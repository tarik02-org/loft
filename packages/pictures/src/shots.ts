import type { Page } from "playwright-core";

export type Theme = "light" | "dark";

/** One thing that a person does in a page. */
type Doing = (page: Page) => Promise<unknown>;

export interface Shot {
  readonly name: string;
  readonly themes: ReadonlyArray<Theme>;
  readonly thread?: string;
  readonly path?: string;
  /** Words that are there once the page has all that belongs to it. */
  readonly shows: string;
  /** Of the window, in pixels of the page. */
  readonly width: number;
  readonly height: number;
  /** How wide it is in a picture. */
  readonly shownAs: number;
  /** Whose buttons lie over the page. */
  readonly buttons?: "mac" | "windows";
  readonly isPhone?: true;
  /** Whether the list of projects is in sight. A phone has none beside a thread. */
  readonly hasSidebar?: boolean;
  /** What the person has done there before. The server keeps the tabs, so it is done once. */
  readonly before?: ReadonlyArray<Doing>;
  /** What they do each time that they come back. */
  readonly after?: ReadonlyArray<Doing>;
}

const press =
  (name: string | RegExp): Doing =>
  (page) =>
    page.getByRole("button", { name, exact: true }).first().click();
/** What is opened so comes beside the thread, and not in its place. */
const pressForSide =
  (name: string | RegExp): Doing =>
  (page) =>
    page
      .getByRole("button", { name, exact: true })
      .first()
      .click({ modifiers: ["Alt"] });
const comes =
  (words: string): Doing =>
  (page) =>
    page.getByText(words).first().waitFor();
/** One that is in the panel with the files: a thread names those that it has changed, too. */
const inFiles = (page: Page, name: string) => page.getByRole("treeitem", { name });
const terminal = (page: Page) => page.getByRole("textbox", { name: "Terminal" });
const types =
  (command: string): Doing =>
  (page) =>
    terminal(page).pressSequentially(`${command}\n`);

/** Which of several panels has the focus as they come is a matter of chance. */
const isInMessage: Doing = (page) => page.getByRole("textbox", { name: "Message" }).click();

const WINDOWS = "A launch window is missing in October";
const LIGHTS = "Tell the crew when a light is late";
const FUEL = "Friday's plan";
const PADS = "Free pads on Friday";
const BOTH = ["light", "dark"] as const;

/** In this order, as each finds what was done in those before it. */
export const SHOTS: ReadonlyArray<Shot> = [
  {
    name: "split",
    themes: BOTH,
    thread: WINDOWS,
    shows: "Commit it, and look at March too",
    width: 1240,
    height: 690,
    shownAs: 1180,
    buttons: "mac",
    hasSidebar: false,
    before: [
      pressForSide("Changes"),
      comes("src/launches.ts"),
      press("Restore"),
      press("File tree"),
      press("Bottom panel"),
      (page) => terminal(page).waitFor(),
      comes("~/launch-windows"),
      types("sh scripts/test.sh"),
      comes("3 passed"),
    ],
    after: [isInMessage],
  },
  {
    name: "chart",
    themes: BOTH,
    thread: "Which shuttles are full?",
    shows: "Add a second shuttle at 8 and at 17",
    width: 775,
    height: 690,
    shownAs: 620,
    buttons: "windows",
    hasSidebar: false,
    after: [(page) => page.getByRole("button", { name: "Open diagram" }).waitFor(), isInMessage],
  },
  {
    name: "pads",
    themes: BOTH,
    thread: PADS,
    shows: "Yes, keep pad 7 for the Juniper",
    width: 836,
    height: 608,
    shownAs: 690,
    hasSidebar: false,
    // The card of the page, as the agent showed it.
    before: [pressForSide("Open Landing pads")],
    after: [isInMessage],
  },
  { name: "phone", themes: BOTH, thread: FUEL, shows: "Allow", width: 402, height: 874, shownAs: 402, isPhone: true },
  {
    name: "phone-list",
    themes: ["dark"],
    path: "/threads",
    shows: "Needs you",
    width: 402,
    height: 874,
    shownAs: 402,
    isPhone: true,
  },
  {
    name: "request",
    themes: ["light"],
    thread: FUEL,
    shows: "Allow",
    width: 1240,
    height: 760,
    shownAs: 1240,
    buttons: "mac",
    hasSidebar: true,
    after: [isInMessage],
  },
  {
    name: "changes",
    themes: ["dark"],
    thread: WINDOWS,
    shows: "src/launches.ts",
    width: 1240,
    height: 760,
    shownAs: 1240,
    hasSidebar: false,
    before: [press("Bottom panel")],
    after: [isInMessage],
  },
  {
    name: "terminal",
    themes: ["light"],
    thread: LIGHTS,
    shows: "beacon         white",
    width: 1240,
    height: 660,
    shownAs: 1240,
    buttons: "windows",
    hasSidebar: false,
    before: [
      press("Bottom panel"),
      (page) => terminal(page).waitFor(),
      comes("~/runway-lights"),
      types("sh scripts/status"),
      comes("beacon         white"),
      press("Side panel"),
      comes("lights.yaml"),
      (page) => inFiles(page, "src").click(),
      (page) => inFiles(page, "watch.ts").dblclick(),
      comes("isLate"),
    ],
    // The address is that of the thread, which comes to the front with it.
    after: [(page) => page.getByRole("tab", { name: "watch.ts" }).click(), comes("isLate")],
  },
  {
    name: "craft",
    themes: ["dark"],
    thread: PADS,
    shows: "Yes, keep pad 7 for the Juniper",
    width: 1240,
    height: 760,
    shownAs: 1240,
    hasSidebar: true,
    after: [isInMessage],
  },
];
