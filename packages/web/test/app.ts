import { typeInto } from "./draw.ts";
import { placeOnPage } from "./page.ts";

import { waitUntil } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import * as UrlPath from "@loft/utils/UrlPath";
import type { TiptapEditorHTMLElement } from "@tiptap/core";
import * as Effect from "effect/Effect";
import { flushSync } from "react-dom";

import { makeConversations } from "./conversations.ts";
import type { StandInServer } from "./standInServer.ts";
import { countRows, marked, rowSaying, rowsInSight, scrollerIn } from "./layout.ts";

// The whole app in a page, from `main.tsx` on, with a stand-in for its server. A test presses and types as a person
// does, and reads what is on the page and what the server was asked: how the app is cut up inside is not its matter.

export { agent, calls, saidNext, user } from "./conversations.ts";

// How long something moves is asked of the app's own styles, which are not there.
document.head.append(
  Object.assign(document.createElement("style"), { textContent: "* { --fold-duration: 1ms; --fold-ease: linear; }" }),
);

/** Looks until something is there. */
const there = <Found>(what: string, look: () => Found | null | undefined): Promise<Found> =>
  Effect.runPromise(
    waitUntil(
      what,
      (found: Found | null | undefined): found is Found => found !== null && found !== undefined,
    )(Effect.sync(look)),
  );
const until = (what: string, isSo: () => boolean): Promise<unknown> => there(what, () => (isSo() ? true : undefined));

/** What somebody hears who cannot see it. */
export const wordsOf = (element: Element): string => {
  const copy = element.cloneNode(true) as Element;
  for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) {
    hidden.remove();
  }
  return element.getAttribute("aria-label") ?? copy.textContent.trim();
};

/** As from the clipboard: a made page has no keyboard. */
const pasteInto = (field: HTMLElement | null, text: string, files: ReadonlyArray<File> = []) => {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: { files, getData: (type: string) => (type === "text/plain" ? text : "") },
  });
  field?.dispatchEvent(event);
};

const NOTHING_SHOWN = document.createElement("div");
/** Whether it is of a project that is only kept, or still on its way: a person does not see that, nor what it has open. */
const isPutAway = (element: Element): boolean =>
  !element.checkVisibility() || element.closest("[data-dock]")?.classList.contains("opacity-0") === true;
/** All of the page that match, as far as a person can come upon them: not what is in projects that are not shown. */
export const allHere = (selector: string): ReadonlyArray<HTMLElement> =>
  [...document.querySelectorAll<HTMLElement>(selector)].filter((one) => !isPutAway(one));
export const oneHere = (selector: string): HTMLElement | null => allHere(selector)[0] ?? null;
/**
 * The page of the tab in front, without those that are behind it. The dock shows a new one only in the next frame: until
 * then nobody can write or press anything in it, and it is not there for a test either.
 */
const page = (): HTMLElement => {
  const pages = allHere("main .dv-render-overlay");
  return (
    pages.find(({ style }) => style.visibility !== "hidden") ?? (pages.length === 0 ? document.body : NOTHING_SHOWN)
  );
};
/** The words there, without those of projects that are not shown. */
const textOf = (element: Element): string =>
  [...element.querySelectorAll("[data-dock]")]
    .filter(isPutAway)
    .reduce((text, dock) => text.replace(dock.textContent, ""), element.textContent);
const shows = (text: string) => textOf(page()).includes(text);
/** The titles of the tabs that are open beside each other. */
const tabs = () => allHere("main [role=tab]");
/** What a message is written in, which only the page of a thread has. */
const messageField = () => page().querySelector<HTMLElement>("[contenteditable=true]");
const sidebar = () => document.querySelector("nav[aria-label=Projects]");
/** The dialog that is open. A toast has that role too, and lies over nothing. */
const dialog = () =>
  allHere("[role=dialog], [role=alertdialog]").findLast((one) => one.closest("[role=region]") === null);
/**
 * Where something is pressed: in what lies over the page, if anything does. A menu lies over a dialog too, and over the
 * menu that it is a part of.
 */
const inFront = () => allHere("[role=menu][data-open]").at(-1) ?? dialog() ?? page();
/** One that is there and cannot be pressed yet waits for something, as a question does that has to say first what is lost. */
const readyOne = (found: HTMLElement | undefined) => (found?.matches(":disabled") === true ? undefined : found);
const PRESSED =
  "button, [role=button], [role=tab], [role=radio], [role=checkbox], [role=menuitem], [role=menuitemcheckbox]";

const called = (name: string) =>
  [...inFront().querySelectorAll<HTMLElement>(PRESSED)].findLast((one) => wordsOf(one) === name);

/**
 * Starts the app, once for a test file, with a project for each of these names and a thread of that name in it. It goes
 * on over the tests of the file, as it does over a day: so each takes a thread of its own.
 */
export async function openApp(
  names: ReadonlyArray<string>,
  prepare?: (server: StandInServer) => void,
  /** Those of a page that is open already, for another one at the same server. */
  conversations = makeConversations(names),
) {
  prepare?.(conversations.server);
  const place = placeOnPage();
  place.id = "root";
  await import("../src/main.tsx");

  const app = {
    ...conversations,
    /** Goes to a thread by its address, and waits until its page can be used. */
    open: async (name: string) => {
      window.history.pushState(null, "", UrlPath.make`/threads/${name}`);
      await app.comesTo(name);
    },
    /** Goes to a place in a thread that is open, by its address. */
    openAt: async (name: string, position: number) => {
      const all = { threadId: ThreadId.make(name), position, path: "/text", start: 0, end: 0 };
      app.server.answer("references.read", () => ({
        reference: { ...all, words: "", who: "agent", at: 0 },
        place: { _tag: "Text", position },
        nth: 0,
        isWhole: true,
        branchId: null,
      }));
      window.history.pushState(null, "", `/threads/${name}?at=${position}/text/0-0`);
      await app.comesTo(name);
    },
    /** Waits until the page of a thread is there, by its title. */
    comesTo: (title: string) =>
      until(
        `the page of ${title}`,
        () =>
          messageField() !== null &&
          tabs().some((tab) => tab.getAttribute("aria-selected") === "true" && wordsOf(tab).includes(title)),
      ),
    tabs: () => tabs().map(wordsOf),
    asksSomething: () => dialog() !== undefined,
    /** How often a text is in the page. */
    count: (text: string) => textOf(page()).split(text).length - 1,
    until,
    sees: (text: string) => until(`“${text}” in the page`, () => shows(text)),
    misses: (text: string) => until(`no “${text}” in the page`, () => !shows(text)),
    countRows: () => countRows(page()),
    rowsInSight: () => rowsInSight(page()),
    rowSaying: (text: string) => rowSaying(page(), text),
    comesIntoSight: (text: string) =>
      until(`“${text}” in sight`, () => rowsInSight(page()).some((row) => row.includes(text))),
    /** The words that are marked, as by a search: all of them near what is in sight, or the one that it is at. */
    marked: (which: "all" | "current" = "all") => marked(which === "all" ? "loft-find" : "loft-find-current"),
    /** Scrolls the conversation, as with a wheel: to a part of all of it, from 0 to 1. */
    scrollTo: (part: number) => {
      const scroller = scrollerIn(page());
      if (scroller !== null) {
        flushSync(() => {
          scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: part === 1 ? 1 : -1, bubbles: true }));
          scroller.scrollTop = part * scroller.scrollHeight;
          // At once, or what is drawn in between would put it back.
          scroller.dispatchEvent(new Event("scroll"));
        });
      }
    },
    /** What is written in the message field. */
    written: () => messageField()?.textContent ?? "",
    /** Something that can be pressed, by what it says or is called. */
    button: (name: string) => there(`something to press that is called ${name}`, () => called(name)),
    /** All in the page that can be pressed and have this in what they say. */
    buttonsSaying: (text: string) =>
      [...page().querySelectorAll<HTMLElement>("button")].filter((one) => one.textContent.includes(text)),
    /** Presses the last one that is called so: of what each message has, that is the one of the newest. */
    press: async (name: string) => {
      const button = await there(`something to press that is called ${name}, and can be`, () => readyOne(called(name)));
      flushSync(() => {
        button.click();
      });
    },
    /** Something in the sidebar, by what it says or is called. */
    besides: (name: string) =>
      [...(sidebar()?.querySelectorAll<HTMLElement>("a, button") ?? [])].find((one) => wordsOf(one) === name),
    /** On a phone, something that can be pressed beside or in the page, by what it begins with or is called. */
    touch: async (name: string) => {
      const found = await there(`something to touch that is called ${name}, and can be`, () =>
        readyOne(
          [...(dialog() ?? document).querySelectorAll<HTMLElement>("a, button, [role=menuitem]")].find(
            (one) => wordsOf(one).startsWith(name) && !isPutAway(one),
          ),
        ),
      );
      flushSync(() => {
        found.click();
      });
    },
    /** Goes to where a thread is begun. */
    pressNew: async () => {
      const link = await there("the link to a new thread", () =>
        [...document.querySelectorAll<HTMLElement>("aside a")].find((one) => wordsOf(one) === "New"),
      );
      link.click();
      await until("the start page", () => page().querySelector("[data-start]") !== null && messageField() !== null);
    },
    /** A key, where the focus is unless something else is named. Answers whether the app has taken it. */
    key: (key: string, { on, ...more }: KeyboardEventInit & { readonly on?: Element | null } = {}) => {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, composed: true, ...more });
      flushSync(() => {
        (on ?? document.activeElement ?? document.body).dispatchEvent(event);
      });
      return event.defaultPrevented;
    },
    focusMessage: () => {
      flushSync(() => {
        messageField()?.focus();
      });
    },
    /** Takes the focus from what has it, so that keys are those of the page. */
    leaveField: () => {
      flushSync(() => {
        if (document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      });
    },
    /** Like a browser, write only where there is a caret in the focused field. */
    typeAtCaret: (text: string) => {
      const field = messageField();
      const selection = document.getSelection();
      if (
        !field ||
        field !== document.activeElement ||
        !selection?.isCollapsed ||
        !field.contains(selection.anchorNode)
      ) {
        throw new Error("No caret in the message field");
      }
      const words = document.createTextNode(text);
      selection.getRangeAt(0).insertNode(words);
      selection.collapse(words, text.length);
    },
    /** Writes into the message field. */
    write: async (text: string) => {
      flushSync(() => {
        pasteInto(messageField(), text);
      });
      await until(`“${text}” in the message field`, () => app.written().includes(text));
    },
    /** Puts files into the message field where its caret is, or into a field of a card. */
    pasteFiles: (files: ReadonlyArray<File>, on = messageField()) => {
      flushSync(() => {
        pasteInto(on, "", files);
      });
    },
    /** Writes into a field of a card or a dialog, by what it is called, or by what it says while it is empty. */
    fill: async (name: string, text: string) => {
      const field = await there(`a field that is called ${name}`, () =>
        [...inFront().querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea, [role=textbox]")].find(
          (one) =>
            one.getAttribute("aria-label") === name ||
            one.placeholder === name ||
            [...(one.labels ?? [])].some((label) => wordsOf(label) === name),
        ),
      );
      flushSync(() => {
        field.focus();
        if (field.isContentEditable) {
          (field as unknown as TiptapEditorHTMLElement).editor?.commands.selectAll();
          pasteInto(field, text);
        } else {
          typeInto(field, text);
        }
      });
      return field;
    },
    /** Sends what is written there with the key for that. */
    send: () => app.key("Enter", { on: messageField() }),
  };
  return app;
}
