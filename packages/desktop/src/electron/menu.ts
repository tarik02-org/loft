import * as Effect from "effect/Effect";
import { EDITS } from "@loft/domain/Shell";
import type { ShellChosen, ShellEdit, ShellMenu } from "@loft/domain/Shell";
import { BrowserWindow, clipboard, Menu, WebContentsView } from "electron";
import type { ContextMenuParams, MenuItemConstructorOptions, WebContents } from "electron";

const isMac = process.platform === "darwin";

interface MenuEntries {
  readonly newWindow: () => void;
  readonly openPage: (contents: number | undefined) => void;
  readonly openLicenses: () => void;
  readonly reload: (contents: WebContents, isAnew: boolean) => void;
}

const contentsOf = (window: Electron.BaseWindow | undefined): WebContents | undefined => {
  if (window === undefined || window.isDestroyed()) {
    return undefined;
  }
  if (window instanceof BrowserWindow) {
    return window.webContents;
  }
  const child = window.contentView.children.find((view) => view instanceof WebContentsView);
  return child === undefined || child.webContents.isDestroyed() ? undefined : child.webContents;
};

/** The page has each key first, and the menu those that it leaves alone. */
export function makeMenu({ newWindow, openPage, openLicenses, reload }: MenuEntries): Electron.Menu {
  const reloadIn = (window: Electron.BaseWindow | undefined, isAnew: boolean) => {
    const contents = contentsOf(window);
    if (contents !== undefined) {
      reload(contents, isAnew);
    }
  };
  const template: ReadonlyArray<MenuItemConstructorOptions> = [
    ...(isMac ? [{ role: "appMenu" } as const] : []),
    {
      label: "&File",
      submenu: [
        { label: "New window", accelerator: "CommandOrControl+Alt+Shift+N", click: newWindow },
        { label: "Open another server…", click: (_item, window) => openPage(contentsOf(window)?.id) },
        { type: "separator" },
        // Without Shift it closes a tab, and must not take the window along after the last one.
        { role: "close", label: "Close window", accelerator: "Shift+CommandOrControl+W" },
        ...(isMac ? [] : [{ role: "quit" } as const]),
      ],
    },
    { role: "editMenu" },
    // The usual one would load the explanation again, and not the page that it is for.
    {
      label: "&View",
      submenu: [
        {
          label: "Reload",
          accelerator: "CommandOrControl+R",
          click: (_item, window) => {
            reloadIn(window, false);
          },
        },
        {
          label: "Force Reload",
          accelerator: "Shift+CommandOrControl+R",
          click: (_item, window) => {
            reloadIn(window, true);
          },
        },
        {
          label: "Toggle Developer Tools",
          accelerator: isMac ? "Alt+Command+I" : "Ctrl+Shift+I",
          click: (_item, window) => {
            contentsOf(window)?.toggleDevTools();
          },
        },
        { type: "separator" },
        {
          label: "Actual Size",
          accelerator: "CommandOrControl+0",
          click: (_item, window) => {
            contentsOf(window)?.setZoomLevel(0);
          },
        },
        {
          label: "Zoom In",
          accelerator: "CommandOrControl+Plus",
          click: (_item, window) => {
            const contents = contentsOf(window);
            if (contents !== undefined) {
              contents.setZoomLevel(contents.getZoomLevel() + 0.5);
            }
          },
        },
        {
          label: "Zoom Out",
          accelerator: "CommandOrControl+-",
          click: (_item, window) => {
            const contents = contentsOf(window);
            if (contents !== undefined) {
              contents.setZoomLevel(contents.getZoomLevel() - 0.5);
            }
          },
        },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    // Not the usual one, which closes the window without Shift.
    { label: "&Window", role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }] },
    { label: "&Help", role: "help", submenu: [{ label: "Licenses", click: openLicenses }] },
  ];
  return Menu.buildFromTemplate([...template]);
}

/**
 * Opens the menu with Alt alone, where the system shows none for a window without a frame. A Mac has it at the top of
 * the screen.
 */
export function openMenuWithAlt(window: Electron.BaseWindow, webContents: WebContents): void {
  if (isMac) {
    return;
  }
  // With another key, or with the pointer, it is for the page.
  let isAlone = false;
  webContents.on("before-input-event", (_event, { type, key }) => {
    if (type === "keyUp" && key === "Alt" && isAlone) {
      Menu.getApplicationMenu()?.popup({ window, x: 0, y: 0 });
    }
    isAlone = type === "keyDown" && key === "Alt";
  });
  webContents.on("before-mouse-event", (_event, { type }) => {
    isAlone &&= type !== "mouseDown";
  });
}

const EDITING: Readonly<Record<ShellEdit, (contents: WebContents) => void>> = {
  cut: (contents) => {
    contents.cut();
  },
  copy: (contents) => {
    contents.copy();
  },
  // As by its keys: the page hears of it, and gets files and pictures too.
  paste: (contents) => {
    contents.paste();
  },
  pastePlain: (contents) => {
    contents.pasteAndMatchStyle();
  },
  selectAll: (contents) => {
    contents.selectAll();
  },
};

const canDo = (
  { canCut, canCopy, canPaste, canSelectAll }: ContextMenuParams["editFlags"],
  hasText: boolean,
): ReadonlyArray<ShellEdit> =>
  EDITS.filter(
    (edit) =>
      ({ cut: canCut, copy: canCopy, paste: canPaste, pastePlain: canPaste && hasText, selectAll: canSelectAll })[edit],
  );

/** The menu that a browser has for text, by the system. */
function showSystemMenu(
  contents: WebContents,
  { isEditable, editFlags, misspelledWord, dictionarySuggestions }: ContextMenuParams,
): void {
  const spelled = misspelledWord === "" ? [] : dictionarySuggestions;
  Menu.buildFromTemplate([
    ...spelled.map((word) => ({
      label: word,
      click: () => {
        contents.replaceMisspelling(word);
      },
    })),
    ...(spelled.length > 0 ? [{ type: "separator" } as const] : []),
    { role: "cut", visible: isEditable, enabled: editFlags.canCut },
    { role: "copy", enabled: editFlags.canCopy },
    { role: "paste", visible: isEditable, enabled: editFlags.canPaste },
  ]).popup();
}

interface TextMenus {
  /** Whether the page draws them itself. */
  readonly areDrawn: () => boolean;
  readonly draw: (menu: ShellMenu) => void;
  readonly run: (effect: Effect.Effect<void>) => void;
}

/**
 * The menus of texts, where the page has let the event through. Held back there, Electron would not tell of it, and only
 * from here is it known which word is misspelled. Answers with what does what was chosen in the last one, once.
 */
export function showContextMenus(
  contents: WebContents,
  { areDrawn, draw, run }: TextMenus,
): (chosen: ShellChosen) => void {
  let last: ContextMenuParams | undefined;
  contents.on("context-menu", (_event, params) => {
    const { isEditable, selectionText, editFlags, misspelledWord, dictionarySuggestions, frame } = params;
    if (!isEditable && selectionText.trim() === "") {
      return;
    }
    // A page within the page, such as a craft, has nobody who would draw one.
    if (frame?.parent !== null || !areDrawn()) {
      showSystemMenu(contents, params);
      return;
    }
    last = params;
    run(
      // It is asked only for the menu: without a text there, nothing would come of pasting one.
      Effect.map(
        Effect.promise(() => clipboard.has("text/plain")),
        (hasText) => {
          draw({
            isField: isEditable,
            can: canDo(editFlags, hasText),
            misspelled: misspelledWord,
            suggestions: dictionarySuggestions,
          });
        },
      ),
    );
  });
  return (chosen) => {
    const asked = last;
    last = undefined;
    if (asked === undefined) {
      return;
    }
    switch (chosen._tag) {
      case "Edit":
        EDITING[chosen.edit](contents);
        break;
      case "Respell":
        contents.replaceMisspelling(chosen.word);
        break;
      case "Learn":
        contents.session.addWordToSpellCheckerDictionary(asked.misspelledWord);
        break;
      case "System":
        showSystemMenu(contents, asked);
        break;
    }
  };
}
