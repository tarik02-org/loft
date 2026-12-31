/** Less than that at the end of the page is a bar of the system or of the browser, and no keyboard. */
export const LEAST_KEYBOARD = 120;
/** And less than that is not even the bar that an iPad with a keyboard shows while somebody writes. */
const LEAST_BAR = 40;

/** Keys that a keyboard on the screen has none of, or says nothing of. */
const OF_A_REAL_ONE: ReadonlySet<string> = new Set([
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "CapsLock",
  "Escape",
  "Tab",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

/** An iPad says that it is a Mac, but no Mac has a screen to touch. */
export const isOfPhoneByApple = (): boolean =>
  /\b(?:iPhone|iPad|iPod)\b/.test(navigator.userAgent) ||
  (/\bMacintosh\b/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** How much of the lower end of the page something lies over, also while somebody looks closer. */
function hiddenBelow(): number {
  const seen = window.visualViewport;
  return seen === null ? 0 : document.documentElement.clientHeight - seen.height * seen.scale;
}

/** Whether the last key was one of a real keyboard, as far as a device with a screen to touch tells. */
let isReal = false;

/**
 * Follows with which keyboard somebody types. No browser says it. On Android only a real key has a `code`; Apple gives
 * one to all of them, so there it goes by keys that only a real keyboard tells of, and by the bar that comes with it.
 */
export function followKeyboard(): void {
  window.addEventListener(
    "keydown",
    ({ key, code }) => {
      const hidden = hiddenBelow();
      if (hidden > LEAST_KEYBOARD) {
        isReal = false;
      } else if (!isOfPhoneByApple()) {
        isReal = code !== "";
      } else if (hidden >= LEAST_BAR || OF_A_REAL_ONE.has(key)) {
        isReal = true;
      }
    },
    // Before whoever asks because of the same key.
    true,
  );
}

/**
 * Whether Enter comes from the keyboard on the screen, which has no Shift+Enter: it begins a line, and a button sends.
 * Where that is not sure it is taken for one, as a message that was sent too early cannot be taken back.
 */
export const isTypedOnScreen = (): boolean => window.matchMedia("(pointer: coarse)").matches && !isReal;
