import { detectPlatform, matchesKeyboardEvent } from "@tanstack/react-hotkeys";
import { copyPicture, wholePictureIn } from "@loft/ui/pictures";

import { placeOf } from "#/commands/place.ts";

/** What dockview has the page of a tab in. */
const PAGE = ".dv-render-overlay";
/** Of the page that somebody draws a selection in. `styles.css` has it reach over all others then. */
const SELECTING = "data-selecting";

/**
 * Has a selection stay in the page that it began in, however far the mouse goes. No browser knows how to say so: over
 * another page it takes the words there, and over what cannot be selected it jumps to any that can.
 */
export function keepSelectionsIn(root: Document): void {
  let isDown = false;
  let page: Element | undefined;
  const end = () => {
    isDown = false;
    page?.removeAttribute(SELECTING);
    page = undefined;
  };
  root.addEventListener(
    "pointerdown",
    ({ pointerType, button }) => {
      end();
      // A finger selects by its handles, and nobody hears when it is done.
      isDown = pointerType === "mouse" && button === 0;
    },
    { capture: true },
  );
  root.addEventListener("selectstart", ({ target }) => {
    if (isDown && target instanceof Node) {
      page = (target instanceof Element ? target : target.parentElement)?.closest(PAGE) ?? undefined;
      page?.setAttribute(SELECTING, "");
    }
  });
  root.addEventListener("pointerup", end, { capture: true });
  root.addEventListener("pointercancel", end, { capture: true });
  window.addEventListener("blur", end);
}

/** Glance is only to look at, beside a conversation. */
const DIALOG = ':is([role="dialog"], [role="alertdialog"])[data-open]:not([data-slot="glance"])';
/** Of what the rows of a conversation are in. */
export const CONVERSATION = { "data-conversation": "" } as const;
const CONVERSATIONS = "[data-conversation]";
/** In a page, what is read in it, without the field below or the list beside it. */
const READ = "[data-find-marks]";
const isInSight = (element: Element) => element.isConnected && element.checkVisibility({ visibilityProperty: true });

/** Finds the page that the person is in, or the dialog, among all that stand beside each other. */
function pageInFront(root: Document): () => Element | null {
  /** The page that was pressed or had the focus last. */
  let last: Element | undefined;
  const note = ({ target }: Event) => {
    last = (target instanceof Element ? target.closest(PAGE) : null) ?? last;
  };
  root.addEventListener("pointerdown", note, { capture: true });
  root.addEventListener("focusin", note);
  return () => {
    const pages = [...root.querySelectorAll(PAGE)].filter(isInSight);
    return (
      [...root.querySelectorAll(DIALOG)].findLast(isInSight) ??
      pages.find((page) => page === last) ??
      pages.find((page) => page.querySelector(CONVERSATIONS) !== null) ??
      root.querySelector("main")
    );
  };
}

/** Whether a key is this one, and nobody has it for themselves: fields, editors and terminals do. */
const isKeyOfPage = (event: KeyboardEvent, keys: "Mod+A" | "Mod+C"): boolean => {
  const place = placeOf(event.composedPath());
  return (
    !event.defaultPrevented &&
    (place === "page" || place === "file") &&
    matchesKeyboardEvent(event, keys, detectPlatform())
  );
};

/** Has the key that selects all take the page that the person is in, and not all that stand beside each other. */
export function selectAllHere(root: Document): void {
  const inFront = pageInFront(root);
  root.addEventListener("keydown", (event) => {
    const here = isKeyOfPage(event, "Mod+A") ? inFront() : null;
    if (here !== null) {
      event.preventDefault();
      root.getSelection()?.selectAllChildren(here.querySelector(READ) ?? here);
    }
  });
}

/** Has the key that copies take the picture that the person looks at, where they have selected nothing. */
export function copyPictureHere(root: Document): void {
  const inFront = pageInFront(root);
  // Safari tells a page nothing of copying where nothing is selected, only of the key.
  root.addEventListener("keydown", (event) => {
    if (!isKeyOfPage(event, "Mod+C") || root.getSelection()?.isCollapsed === false) {
      return;
    }
    const page = inFront();
    const picture = page === null ? undefined : wholePictureIn(page);
    if (picture !== undefined) {
      event.preventDefault();
      copyPicture(picture);
    }
  });
}
