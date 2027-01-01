import { endedMessage } from "@loft/client/queries/terminals";
import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Terminal from "@loft/domain/Terminal";
import { WTerm } from "@wterm/dom";
import "@wterm/dom/css";
import { GhosttyCore } from "@wterm/ghostty";
import ghosttyWasm from "@wterm/ghostty/ghostty-vt.wasm?url";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AtSignIcon, ClipboardPasteIcon, CopyIcon, QuoteIcon, TextSelectIcon, WifiOffIcon } from "lucide-react";
import { useEffectEvent, useRef, useState } from "react";

import { ContextMenu } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { canPaste, copyText } from "@loft/ui/copying";
import { showFailure } from "@loft/ui/toasts";
import * as UrlPath from "@loft/utils/UrlPath";
import { answerOf } from "@loft/utils/answering";
import * as ErrorText from "@loft/utils/ErrorText";
import { linesOf, placeAt, rowFor, TerminalPlace } from "#/components/dock/terminalPlace.ts";
import type { TerminalRows } from "#/components/dock/terminalPlace.ts";
import { composers } from "@loft/client/message/composers";
import { AboveKeyBar } from "#/components/frame/AboveKeyBar.tsx";
import { TerminalKeys } from "#/components/phone/TerminalKeys.tsx";
import { bringsKeyboard, useIsPhone } from "@loft/ui/useIsPhone";
import { useFocusWhenShown } from "#/dock/panel.ts";
import { useFork } from "@loft/plugin/client/effects";
import { useViewRef } from "@loft/plugin/client/view";
import { keptHere } from "@loft/ui/kept";
import type { Kept } from "@loft/ui/kept";
import { openSocket } from "@loft/client/connection/socket";

const encodeInput = Schema.encodeSync(Schema.fromJsonString(Terminal.TerminalInput));
const decodeEnded = Schema.decodeUnknownSync(Schema.fromJsonString(Terminal.TerminalEnded));

const HISTORY_LINES = 20_000;
const RESET = "\u001Bc";

/** What the keyboard of a phone does not have. */
export type TerminalKey = "Escape" | "Tab" | "ArrowLeft" | "ArrowUp" | "ArrowDown" | "ArrowRight";
const PLAIN: Partial<Record<TerminalKey, string>> = { Escape: "\u001B", Tab: "\t" };

interface Screen {
  readonly term: WTerm;
  /** As if somebody pressed it on a keyboard. */
  readonly press: (key: TerminalKey) => void;
  /** Has the next character that is typed be with Ctrl. */
  readonly holdCtrl: (isHeld: boolean) => void;
  readonly paste: (text: string) => void;
}

/** The rows of a core as they are now, but for those that it had before `dropped` was counted from. */
function rowsOf(core: GhosttyCore, droppedAtFirst: number): TerminalRows {
  const history = core.getScrollbackCount();
  const columns = core.getCols();
  // It counts its history from the newest row.
  const cellsOf = (row: number) =>
    row < history
      ? Array.from({ length: core.getScrollbackLineLen(history - 1 - row) }, (_, at) =>
          core.getScrollbackCell(history - 1 - row, at),
        )
      : Array.from({ length: columns }, (_, at) => core.getCell(row - history, at));
  return {
    count: history + core.getRows(),
    columns,
    dropped: core.getScrollbackDiscardedCount() - droppedAtFirst,
    continues: (row) =>
      (row < history ? core.getScrollbackRowMetadata(history - 1 - row) : core.getRowMetadata(row - history))
        ?.continuesPrevious === true,
    textAt: (row) =>
      cellsOf(row)
        .filter(({ width, spacerHead }) => width !== 0 && spacerHead !== true)
        .map(({ char, chars }) => chars ?? String.fromCodePoint(char === 0 ? 32 : char))
        .join(""),
  };
}

/** How far from the end still is at the end, as the library has it. */
const NEAR_END = 5;

/** Not while somebody scrolls: to tell the line at the top, all rows above it are counted, of which there may be many. */
const RESTED_AFTER_MILLISECONDS = 150;

/** Has a terminal stay at the line that a person scrolled to, whenever all of it is printed anew. */
function holdPlace(element: HTMLElement, term: WTerm, core: GhosttyCore, kept: Kept<TerminalPlace | undefined>) {
  let droppedAtFirst = 0;
  /** As it was when the library drew last, while it is kept from drawing. */
  let droppedWhenDrawn: number | undefined;
  let isWhole = false;
  let isPlaced = false;
  const isSeen = () => element.clientHeight > 0 && document.visibilityState === "visible";
  const rowHeight = () => Number.parseFloat(element.style.getPropertyValue("--term-row-height")) || 1;

  /** Where somebody has scrolled to since a place was kept, and how many rows were dropped by then. */
  let scrolledTo: { readonly row: number; readonly dropped: number } | undefined;
  let resting = 0;
  const keep = () => {
    window.clearTimeout(resting);
    if (scrolledTo !== undefined && !core.usingAltScreen()) {
      const { row, dropped } = scrolledTo;
      const now = row - (core.getScrollbackDiscardedCount() - dropped);
      kept.write(placeAt(rowsOf(core, droppedAtFirst), Math.max(0, now)));
    }
    scrolledTo = undefined;
  };
  const onScroll = () => {
    if (!isPlaced || !isSeen() || core.usingAltScreen()) {
      return;
    }
    window.clearTimeout(resting);
    const { scrollTop, scrollHeight, clientHeight } = element;
    if (scrollHeight - scrollTop - clientHeight < NEAR_END) {
      scrolledTo = undefined;
      kept.write(undefined);
      return;
    }
    scrolledTo = { row: Math.round(scrollTop / rowHeight()), dropped: core.getScrollbackDiscardedCount() };
    resting = window.setTimeout(keep, RESTED_AFTER_MILLISECONDS);
  };
  const draw = () => {
    droppedWhenDrawn = undefined;
    term.setRenderingPaused(false);
  };
  const settle = () => {
    if (isPlaced || !isWhole || !isSeen()) {
      return;
    }
    const place = core.usingAltScreen() ? undefined : kept.read();
    if (place === undefined) {
      isPlaced = true;
      draw();
      element.scrollTop = element.scrollHeight;
      return;
    }
    const rows = rowsOf(core, droppedAtFirst);
    const grid = element.querySelector<HTMLElement>(".term-grid");
    // When the library draws, it goes up by as many rows as were dropped since it drew last.
    const dropped = core.getScrollbackDiscardedCount();
    const goesUp = Math.max(0, dropped - (droppedWhenDrawn ?? dropped));
    // Before it is drawn there is nothing to scroll: until then it is as high as it will be.
    grid?.style.setProperty("min-height", `${(rows.count + goesUp) * rowHeight()}px`);
    draw();
    element.scrollTop = (rowFor(rows, place) + goesUp) * rowHeight();
    // The library draws what is in sight in the next frame, if it knows by then that somebody has scrolled.
    element.dispatchEvent(new Event("scroll"));
    window.requestAnimationFrame(() => {
      grid?.style.removeProperty("min-height");
      isPlaced = true;
    });
  };
  // Behind another tab it has no size, and loses where it was.
  const sizes = new ResizeObserver(() => {
    if (element.clientHeight === 0) {
      isPlaced = false;
    }
    settle();
  });
  sizes.observe(element);
  element.addEventListener("scroll", onScroll, { passive: true });
  // Before the store is saved, which hears of the same.
  window.addEventListener("pagehide", keep, { capture: true });
  window.addEventListener("visibilitychange", keep, { capture: true });
  document.addEventListener("visibilitychange", settle);
  return {
    /** All of it comes again. What is seen stays until then: nobody is to see it run by. */
    begin: () => {
      keep();
      droppedWhenDrawn ??= core.getScrollbackDiscardedCount();
      isWhole = false;
      isPlaced = false;
      term.setRenderingPaused(true);
      term.write(RESET);
      droppedAtFirst = core.getScrollbackDiscardedCount();
    },
    /** All that was printed before is there. */
    end: () => {
      isWhole = true;
      settle();
    },
    stop: () => {
      keep();
      sizes.disconnect();
      element.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", keep, { capture: true });
      window.removeEventListener("visibilitychange", keep, { capture: true });
      document.removeEventListener("visibilitychange", settle);
    },
  };
}

interface ScreenOptions {
  readonly terminalId: Terminal.TerminalId;
  readonly kept: Kept<TerminalPlace | undefined>;
  readonly onCtrlUsed: () => void;
  readonly onAway: (isAway: boolean) => void;
  /** Answers with what is said of that below what it printed. */
  readonly onEnded: (ended: Terminal.TerminalEnded) => string;
  readonly onPrinted: (lines: () => ReadonlyArray<string>) => void;
}

/** Its own element: the library takes it over, and leaves what it did to it. */
const elementIn = (container: HTMLElement | null) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const element = document.createElement("div");
      element.className = "loft-terminal";
      container?.append(element);
      return element;
    }),
    (element) =>
      Effect.sync(() => {
        element.remove();
      }),
  );

/**
 * Draws a terminal of the server, for as long as the scope is there. Its text is text of the page, and its colors are
 * CSS.
 */
const openScreen = Effect.fnUntraced(function* (
  container: HTMLElement | null,
  { terminalId, kept, onCtrlUsed, onAway, onEnded, onPrinted }: ScreenOptions,
) {
  const element = yield* elementIn(container);
  const core = yield* answerOf(() => GhosttyCore.load({ wasmPath: ghosttyWasm, scrollbackLines: HISTORY_LINES }));
  let ended = false;
  let isCtrlHeld = false;
  let ready = false;
  const type = (data: string) => {
    if (!ended) {
      socket.send(encodeInput({ _tag: "Input", data }));
    }
  };
  // A terminal behind another tab has no size, and must not give its program one.
  const sendSize = () => {
    if (ready && element.offsetWidth > 0) {
      socket.sendNow(encodeInput({ _tag: "Resize", cols: term.cols, rows: term.rows }));
    }
  };
  /** The library knows what a program wants to get for a key. */
  const pressed = (key: string, ctrlKey: boolean) => {
    element.querySelector("textarea")?.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, cancelable: true }));
  };
  const made = () =>
    new WTerm(element, {
      core,
      cursorBlink: true,
      onData: (data) => {
        if (isCtrlHeld) {
          isCtrlHeld = false;
          onCtrlUsed();
          if (data.length === 1) {
            pressed(data, true);
            return;
          }
        }
        type(data);
      },
      onResize: sendSize,
    });
  const term = yield* Effect.acquireRelease(Effect.sync(made), (one) =>
    Effect.sync(() => {
      one.destroy();
    }),
  );
  // Not to be taken away in the middle of it.
  yield* Effect.uninterruptible(answerOf(() => term.init()));
  const place = yield* Effect.acquireRelease(
    Effect.sync(() => holdPlace(element, term, core, kept)),
    ({ stop }) => Effect.sync(stop),
  );
  const socket = yield* openSocket(UrlPath.make`/api/terminals/${terminalId}/socket`, {
    onOpen: () => {
      // The server sends everything again from the start.
      place.begin();
      ready = true;
      sendSize();
    },
    onMessage: (data) => {
      if (typeof data !== "string") {
        if (data.length === 0) {
          place.end();
        } else {
          term.write(data);
          onPrinted(() => linesOf(rowsOf(core, 0)));
        }
        return false;
      }
      ended = true;
      term.write(`\r\n\u001B[90m${onEnded(decodeEnded(data))}\u001B[0m\u001B[?25l`);
      return true;
    },
    onAway,
    onLost: () => {
      showFailure("Your last input wasn't sent", new Error("The terminal was offline"));
    },
  });
  const screen: Screen = {
    term,
    press: (key) => {
      const plain = PLAIN[key];
      if (plain !== undefined) {
        // After "Esc", the library leaves "Tab" to the page.
        type(plain);
        return;
      }
      pressed(key, isCtrlHeld);
    },
    holdCtrl: (isHeld) => {
      isCtrlHeld = isHeld;
    },
    paste: (text) => {
      const typed = text.replace(/\r?\n/g, "\r").replaceAll("\u001B", "");
      // So a shell that asks for it takes several lines as text, and does not run each.
      type(core.bracketedPaste() ? `\u001B[200~${typed}\u001B[201~` : typed);
    },
  };
  return screen;
});

interface TerminalViewProps {
  readonly terminalId: Terminal.TerminalId;
  /** Without it a message cannot speak of it. */
  readonly onMention?: () => void;
  readonly whenLost?: string;
  readonly onEnd?: () => void;
  /** Hears all lines each time, so it is only for a program that prints little. */
  readonly onPrinted?: (lines: ReadonlyArray<string>) => void;
  /** What it prints is secret: none of it is kept with where it is scrolled to, or offered for a message. */
  readonly isPrivate?: boolean;
}

/** One terminal's screen and keyboard. The component must be keyed by the terminal. */
export function TerminalView({
  terminalId,
  onMention,
  whenLost = "This terminal no longer exists",
  onEnd,
  onPrinted,
  isPrivate = false,
}: TerminalViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const screen = useRef<Screen>(undefined);
  const [error, setError] = useState<string>();
  const [isCtrlHeld, setIsCtrlHeld] = useState(false);
  const [isAway, setIsAway] = useState(false);
  const isPhone = useIsPhone();
  const start = useStart();
  const [keptUntilClosed] = useState(() => keptHere<TerminalPlace>());
  const keptForLater = useViewRef("scroll", TerminalPlace);
  const kept = isPrivate ? keptUntilClosed : keptForLater;
  useFocusWhenShown(() => {
    if (!bringsKeyboard()) {
      screen.current?.term.focus();
    }
  });
  const ended = useEffectEvent((how: Terminal.TerminalEnded) => {
    onEnd?.();
    return endedMessage(how, whenLost);
  });
  const printed = useEffectEvent((lines: () => ReadonlyArray<string>) => onPrinted?.(lines()));
  useFork(
    () =>
      openScreen(container.current, {
        terminalId,
        kept,
        onCtrlUsed: () => {
          setIsCtrlHeld(false);
        },
        onAway: setIsAway,
        onEnded: (how) => ended(how),
        onPrinted: (lines) => printed(lines),
      }).pipe(
        Effect.flatMap((opened) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              screen.current = opened;
              const { activeElement } = document;
              if (
                !bringsKeyboard() &&
                (activeElement === document.body || container.current?.contains(activeElement) === true)
              ) {
                opened.term.focus();
              }
            }),
            () =>
              Effect.sync(() => {
                if (screen.current === opened) {
                  screen.current = undefined;
                }
              }),
          ),
        ),
        // BOUNDARY: Ghostty promises reject with untagged Reasons; every startup failure belongs in the terminal pane.
        Effect.catch((cause) =>
          Effect.sync(() => {
            setError(ErrorText.of(cause));
          }),
        ),
      ),
    [terminalId, kept],
  );

  if (error !== undefined) {
    return <p className="p-4 text-sm text-error-foreground">Couldn't start the terminal: {error}</p>;
  }
  const paste = () => {
    start(
      answerOf(() => navigator.clipboard.readText()).pipe(
        Effect.map((text) => {
          screen.current?.paste(text);
          screen.current?.term.focus();
        }),
        orTell("Couldn't paste"),
      ),
    );
  };
  const entries = (): ReadonlyArray<MenuEntry> => {
    const selected = screen.current?.term.getSelectionText() ?? "";
    return [
      {
        label: "Copy",
        icon: CopyIcon,
        disabled: selected === "",
        onSelect: () => {
          copyText(selected);
        },
      },
      canPaste() && {
        label: "Paste",
        icon: ClipboardPasteIcon,
        onSelect: paste,
      },
      {
        // Not "Select all": the library forgets that selection as soon as a menu takes the focus.
        label: "Copy all",
        icon: TextSelectIcon,
        onSelect: () => {
          const all = screen.current?.term.readText();
          if (all !== undefined) {
            copyText(all.then((text) => text.trimEnd()));
          }
        },
      },
      "separator",
      !isPrivate &&
        selected !== "" && {
          label: "Quote selection",
          icon: QuoteIcon,
          onSelect: () => composers.current()?.insertQuote(selected),
        },
      onMention !== undefined && { label: "Mention in message", icon: AtSignIcon, onSelect: onMention },
    ];
  };
  return (
    <>
      {isAway && (
        // Without a height of its own, or the program would be given another size.
        <div className="relative z-10 h-0 shrink-0">
          <p
            role="status"
            className="absolute end-0 top-0 flex items-center gap-1.5 rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground"
          >
            <WifiOffIcon aria-hidden className="size-3.5 text-muted-foreground" />
            Offline
          </p>
        </div>
      )}
      <ContextMenu
        render={<div ref={container} data-keys="terminal" className="min-h-0 w-full flex-1" />}
        entries={entries}
      />
      {/* Its last line is where one writes. Its program is told of each size. */}
      <AboveKeyBar isAtOnce />
      {isPhone && (
        <TerminalKeys
          isCtrlHeld={isCtrlHeld}
          onCtrl={(isHeld) => {
            screen.current?.holdCtrl(isHeld);
            setIsCtrlHeld(isHeld);
          }}
          onPress={(key) => screen.current?.press(key)}
          entries={entries}
        />
      )}
    </>
  );
}
