import { useRuntime } from "@loft/plugin/host/runtime";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import * as Effect from "effect/Effect";
import type * as Fiber from "effect/Fiber";
import * as Schedule from "effect/Schedule";
import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, EllipsisIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import type { TerminalKey } from "#/components/dock/TerminalView.tsx";
import { MenuSheet } from "#/components/phone/MenuSheet.tsx";

const KEY =
  "flex h-10 min-w-0 flex-1 cursor-pointer touch-manipulation items-center justify-center rounded-(--control-radius) bg-secondary text-sm font-medium active:bg-accent aria-pressed:bg-chosen aria-pressed:text-link [&_svg]:size-4.5";

/** An arrow that is held goes on after so long, and then again after each so long. */
const HOLDS = 400;
const AGAIN = 60;

const ARROWS = [
  { key: "ArrowLeft", label: "Left", icon: ArrowLeftIcon },
  { key: "ArrowUp", label: "Up", icon: ArrowUpIcon },
  { key: "ArrowDown", label: "Down", icon: ArrowDownIcon },
  { key: "ArrowRight", label: "Right", icon: ArrowRightIcon },
] as const;

interface ArrowProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}

function Arrow({ label, onPress, children }: ArrowProps) {
  const runtime = useRuntime();
  const repeating = useRef<Fiber.Fiber<unknown>>(undefined);
  /** Then the click at its end is not one more. */
  const wasHeld = useRef(false);
  const release = () => {
    repeating.current?.interruptUnsafe();
    repeating.current = undefined;
  };
  useEffect(() => () => repeating.current?.interruptUnsafe(), []);

  return (
    <button
      type="button"
      aria-label={label}
      className={KEY}
      onPointerDown={() => {
        release();
        wasHeld.current = false;
        const press = Effect.sync(() => {
          wasHeld.current = true;
          onPress();
        });
        repeating.current = runtime.runFork(Effect.repeat(press, Schedule.spaced(AGAIN)).pipe(Effect.delay(HOLDS)));
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onClick={() => {
        if (!wasHeld.current) {
          onPress();
        }
        wasHeld.current = false;
      }}
    >
      {children}
    </button>
  );
}

interface TerminalKeysProps {
  /** Whether the next key is with Ctrl. */
  readonly isCtrlHeld: boolean;
  readonly onCtrl: (isHeld: boolean) => void;
  readonly onPress: (key: TerminalKey) => void;
  /** What else there is to do in a terminal. */
  readonly entries: () => ReadonlyArray<MenuEntry>;
}

/** Above the keyboard of a phone, what that does not have. */
export function TerminalKeys({ isCtrlHeld, onCtrl, onPress, entries }: TerminalKeysProps) {
  const [shown, setShown] = useState<ReadonlyArray<MenuEntry>>();
  const [isOpen, setIsOpen] = useState(false);
  const plain = (key: TerminalKey, says: string) => (
    <button
      type="button"
      className={KEY}
      onClick={() => {
        onPress(key);
      }}
    >
      {says}
    </button>
  );
  return (
    <div
      role="toolbar"
      tabIndex={-1}
      aria-label="Keys"
      className="-mx-2 hidden shrink-0 gap-1 pt-2 in-data-keyboard:flex"
      // The terminal keeps the focus, and with it the keyboard.
      onMouseDown={(event) => {
        event.preventDefault();
      }}
    >
      {plain("Escape", "Esc")}
      {plain("Tab", "Tab")}
      <button
        type="button"
        aria-pressed={isCtrlHeld}
        className={KEY}
        onClick={() => {
          onCtrl(!isCtrlHeld);
        }}
      >
        Ctrl
      </button>
      {ARROWS.map(({ key, label, icon: Icon }) => (
        <Arrow
          key={key}
          label={label}
          onPress={() => {
            onPress(key);
          }}
        >
          <Icon aria-hidden />
        </Arrow>
      ))}
      <button
        type="button"
        aria-label="More"
        className={KEY}
        onClick={() => {
          setShown(entries());
          setIsOpen(true);
        }}
      >
        <EllipsisIcon aria-hidden />
      </button>
      {shown !== undefined && (
        <MenuSheet
          open={isOpen}
          title="Terminal"
          entries={shown}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      )}
    </div>
  );
}
