import type { HeldBy } from "@loft/ui/DictationBar";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { PointerEvent } from "react";

/** A click comes only after the button was let go, on some phones not at once. It is no press of its own. */
const CLICK_MS = 100;

interface HoldingOptions {
  /** Whether a press on the button begins it, and does not lead somewhere else. */
  readonly canBegin: boolean;
  readonly onBegin: () => void;
  /** What a press does that nobody holds, such as one by a screen reader. */
  readonly onPress: () => void;
  readonly onRelease: () => void;
}

/** A button, and keys, that do something for as long as they are held. */
export function useHolding({ canBegin, onBegin, onPress, onRelease }: HoldingOptions) {
  const [by, setBy] = useState<HeldBy>();
  const isPressed = useRef(false);
  const released = useEffectEvent(() => {
    setBy(undefined);
    onRelease();
  });
  useEffect(() => {
    if (by !== "key") {
      return undefined;
    }
    // Any of them: a Mac tells of no other key that is let go while ⌘ is down.
    const onKeyUp = () => released();
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [by]);
  const letGo = () => {
    window.setTimeout(() => {
      isPressed.current = false;
      setBy(undefined);
    }, CLICK_MS);
  };
  return {
    by,
    /** Called as the keys go down. */
    byKey: () => {
      setBy("key");
    },
    button: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        if (event.button === 0 && canBegin) {
          event.currentTarget.setPointerCapture(event.pointerId);
          isPressed.current = true;
          setBy("pointer");
          onBegin();
        }
      },
      onPointerUp: () => {
        if (isPressed.current) {
          onRelease();
          letGo();
        }
      },
      // The system took the finger away, and nobody has said that they are done.
      onPointerCancel: letGo,
      onContextMenu: (event: { readonly preventDefault: () => void }) => {
        if (isPressed.current) {
          event.preventDefault();
        }
      },
      onClick: () => {
        if (!isPressed.current) {
          onPress();
        }
      },
    },
  };
}
