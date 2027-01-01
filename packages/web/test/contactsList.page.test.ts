import { allHere, openApp } from "./app.ts";
import { typeInto } from "./draw.ts";
import { actionsAtBottom } from "./listActions.ts";
import { coding } from "./runningPlugin.ts";

import { PluginId } from "@loft/domain/Plugin";
import { ZoneId } from "@loft/domain/Zone";
import type { Zone } from "@loft/domain/Zone";
import { ContactId, HandleId, ProposalId } from "@loft/plugin-contacts/Contact";
import type { ContactLine } from "@loft/plugin-contacts/Contact";
import { ContactRpcs } from "@loft/plugin-contacts/ContactRpcs";
import { flushSync } from "react-dom";
import { beforeAll, beforeEach, expect, it } from "vite-plus/test";

// The unified compact Contacts page: toolbar search/filters, row details, bulk delete, and bulk merge.

const [PERSONAL, WORK] = [ZoneId.make("personal"), ZoneId.make("work")];
const ZONES: ReadonlyArray<Zone> = [
  { id: PERSONAL, name: "Personal", isUsual: true, settings: {} },
  { id: WORK, name: "Work", isUsual: false, settings: {} },
];

const ME = ContactId.make("00000000-0000-4000-8000-000000000001");
const OLENA = ContactId.make("00000000-0000-4000-8000-000000000002");
const DMYTRO = ContactId.make("00000000-0000-4000-8000-000000000003");
const BOT = ContactId.make("00000000-0000-4000-8000-000000000004");
const SEEN = ContactId.make("00000000-0000-4000-8000-000000000005");

const FIRST: ReadonlyArray<ContactLine> = [
  {
    id: ME,
    name: "Taras Fomin",
    note: "",
    isMe: true,
    isBot: false,
    isOnlySeen: false,
    handles: [
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000101"),
        who: { service: "github", place: "github.com", id: "1", handle: "tarik02", isBot: false },
        serviceName: "GitHub",
        zoneIds: [PERSONAL, WORK],
      },
    ],
  },
  {
    id: OLENA,
    name: "Olena Kovalenko",
    note: "Design lead",
    isMe: false,
    isBot: false,
    isOnlySeen: false,
    handles: [
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000102"),
        who: { service: "github", place: "github.com", id: "2", handle: "olenak", isBot: false },
        serviceName: "GitHub",
        zoneIds: [WORK],
      },
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000103"),
        who: { service: "slack", place: "acme.slack.com", id: "s2", handle: "olena", isBot: false },
        serviceName: "Slack",
        zoneIds: [WORK],
      },
    ],
  },
  {
    id: DMYTRO,
    name: "Dmytro Savchenko",
    note: "",
    isMe: false,
    isBot: false,
    isOnlySeen: false,
    handles: [
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000104"),
        who: { service: "telegram", place: "telegram.org", id: "t3", handle: "dmytro", isBot: false },
        serviceName: "Telegram",
        zoneIds: [PERSONAL],
      },
    ],
  },
  {
    id: BOT,
    name: "Renovate",
    note: "Dependency updates",
    isMe: false,
    isBot: true,
    isOnlySeen: false,
    handles: [
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000105"),
        who: { service: "github", place: "github.com", id: "b1", handle: "renovate[bot]", isBot: true },
        serviceName: "GitHub",
        zoneIds: [WORK],
      },
    ],
  },
  {
    id: SEEN,
    name: "Alex Rivera",
    note: "",
    isMe: false,
    isBot: false,
    isOnlySeen: true,
    handles: [
      {
        id: HandleId.make("00000000-0000-4000-8000-000000000106"),
        who: { service: "github", place: "github.com", id: "u5", handle: "arivera", isBot: false },
        serviceName: "GitHub",
        zoneIds: [WORK],
      },
    ],
  },
];

let lines: ReadonlyArray<ContactLine> = FIRST;
const removed: Array<ContactId> = [];
const joined: Array<{ readonly contactId: ContactId; readonly into: ContactId }> = [];

let app: Awaited<ReturnType<typeof openApp>>;

beforeAll(async () => {
  app = await openApp(["Tides"], (loft) => {
    loft.answer("zones.list", () => ZONES);
    loft.answer("plugins.watch", () => [[{ ...coding, id: PluginId.make("contacts"), name: "Contacts" }]]);
    loft.answerFor("contacts", ContactRpcs, {
      list: () => lines,
      proposals: () => [
        {
          id: ProposalId.make("00000000-0000-4000-8000-000000000201"),
          contactId: OLENA,
          about: { _tag: "Note" as const, note: "Lead" },
          reason: "New role",
          threadId: null,
          isFromOutside: false,
          at: 1,
        },
      ],
      remove: ({ contactId }) => {
        removed.push(contactId);
        lines = lines.filter(({ id }) => id !== contactId);
      },
      join: ({ contactId, into }) => {
        joined.push({ contactId, into });
        lines = lines.filter(({ id }) => id !== contactId);
        return into;
      },
    });
  });
  window.history.pushState(null, "", "/pages/contacts");
  await app.until("contacts list", () => rowOf(OLENA) !== null);
});

const main = () => document.querySelector("main");
const rowOf = (id: ContactId) => main()?.querySelector<HTMLElement>(`[data-setting="${id}"]`) ?? null;
const bodyOf = (id: ContactId) => rowOf(id)?.querySelector<HTMLElement>("button:not([role])") ?? null;
const boxOf = (id: ContactId) => rowOf(id)?.querySelector<HTMLElement>("[role=checkbox]") ?? null;
const press = (on: HTMLElement | null | undefined, keys: MouseEventInit = {}) => {
  flushSync(() => {
    on?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...keys }));
  });
};
const searchField = () => main()?.querySelector<HTMLInputElement>('input[aria-label="Search contacts"]') ?? null;
const setWords = async (words: string) => {
  const field = searchField();
  if (field !== null) {
    flushSync(() => {
      typeInto(field, words);
    });
  }
  await app.until("the search", () => field?.value === words);
};
const chosen = () =>
  [...(main()?.querySelectorAll("[role=checkbox][aria-checked=true]") ?? [])].map((one) =>
    one.getAttribute("aria-label")?.replace("Select ", ""),
  );
const toolbar = () =>
  main()?.querySelector<HTMLElement>('[role="toolbar"][aria-label="Actions for selected contacts"]');
const dialog = () =>
  allHere("[role=alertdialog], [role=dialog]").findLast((one) => one.closest("[role=region]") === null);
const trigger = () => main()?.querySelector<HTMLElement>('[role=combobox][aria-label^="Filter"]');
const chooseFilter = async (option: string) => {
  flushSync(() => {
    trigger()?.click();
  });
  const wanted = () =>
    [...document.querySelectorAll<HTMLElement>("[role=option]")].find((one) => one.textContent === option);
  await app.until(option, () => wanted() !== undefined);
  flushSync(() => {
    wanted()?.click();
  });
  flushSync(() => {
    trigger()?.click();
  });
  await app.until("filter closed", () => trigger()?.getAttribute("aria-expanded") !== "true");
};

beforeEach(async () => {
  removed.length = 0;
  joined.length = 0;
  lines = FIRST;
  const clear = main()?.querySelector<HTMLElement>("[aria-label='Clear selection']");
  if (clear !== null && clear !== undefined) {
    press(clear);
  }
  if (searchField()?.value) {
    await setWords("");
  }
  for (const chip of main()?.querySelectorAll<HTMLElement>('button[aria-label^="Remove filter "]') ?? []) {
    press(chip);
  }
  await app.until("known contacts shown", () => rowOf(OLENA) !== null && rowOf(DMYTRO) !== null);
});

it("counts proposals, not the contacts in the list", () => {
  expect(document.querySelector("nav[aria-label=Pages] a[href*=contacts]")?.textContent).toContain("1 waiting for you");
});

it("keeps actions at the bottom of the page on a short list", () => {
  press(boxOf(OLENA));
  expect(actionsAtBottom()).toBe(true);
});

it("finds contacts by words and service, and shows both notes and identities", async () => {
  expect(searchField()).not.toBeNull();
  // Shows Olena's note AND her services/handles at a glance.
  expect(rowOf(OLENA)?.textContent).toContain("Design lead");
  expect(rowOf(OLENA)?.textContent).toContain("GitHub");
  expect(rowOf(SEEN)).toBeNull();

  // Searching finds only-seen contacts too.
  await setWords("Alex");
  await app.until("only-seen contact found by search", () => rowOf(SEEN) !== null && rowOf(OLENA) === null);
  await setWords("");
  await app.until("known contacts back", () => rowOf(OLENA) !== null);

  // Filter by Service facet.
  await chooseFilter("Telegram");
  await app.until("only Telegram contacts shown", () => rowOf(DMYTRO) !== null && rowOf(OLENA) === null);
  press(main()?.querySelector<HTMLElement>('button[aria-label="Remove filter Service: Telegram"]'));
  await app.until("all known restored", () => rowOf(OLENA) !== null && rowOf(DMYTRO) !== null);
});

it("offers only a single pair to merge and never a bot into your own account", () => {
  press(boxOf(ME));
  press(bodyOf(BOT));
  expect(toolbar()?.textContent).not.toContain("Merge");
  press(bodyOf(OLENA));
  expect(toolbar()?.textContent).not.toContain("Merge");
});

it("merges a pair and confirms deletion without deleting yourself", async () => {
  press(boxOf(OLENA));
  press(bodyOf(DMYTRO));
  expect(chosen()).toEqual(["Olena Kovalenko", "Dmytro Savchenko"]);
  expect(toolbar()?.textContent).toContain("2 selected");

  // Merge two selected contacts from the bulk toolbar.
  press(toolbar()?.querySelector<HTMLElement>('button[aria-label="Merge selected contacts"]'));
  await app.until("merge dialog", () => dialog()?.textContent.includes("Merge 2 contacts?") === true);
  await app.press("Merge");
  await app.until("merge complete", () => joined.length === 1 && dialog() === undefined && toolbar() === null);
  expect(joined).toEqual([{ contactId: DMYTRO, into: OLENA }]);

  // Bulk delete confirms and never deletes isMe.
  lines = FIRST;
  press(boxOf(ME));
  press(bodyOf(BOT));
  expect(chosen()).toEqual(["Taras Fomin", "Renovate"]);
  press(toolbar()?.querySelector<HTMLElement>('button[aria-label="Delete selected contacts"]'));
  await app.until("delete dialog", () => dialog()?.textContent.includes("Delete “Renovate”?") === true);
  await app.press("Delete");
  await app.until("bot removed", () => removed.length === 1);
  expect(removed).toEqual([BOT]);
});
