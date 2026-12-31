import { PHONE, sizePage } from "./page.ts";
import type { WIDE } from "./page.ts";

// What a browser says of the device that it is on, and the keyboard on its screen. To be called before the editor is
// loaded, which looks once.

interface Device {
  readonly size: typeof WIDE;
  readonly vendor: string;
  readonly maxTouchPoints: number;
  readonly userAgent: string;
}

export const IPHONE: Device = {
  size: PHONE,
  vendor: "Apple Computer, Inc.",
  maxTouchPoints: 5,
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1",
};
export const IPAD: Device = {
  size: { width: 1194, height: 802 },
  vendor: "Apple Computer, Inc.",
  maxTouchPoints: 5,
  userAgent:
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15",
};
export const ANDROID: Device = {
  size: PHONE,
  vendor: "Google Inc.",
  maxTouchPoints: 5,
  userAgent:
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36",
};
export const NARROW_WINDOW: Device = {
  size: PHONE,
  vendor: "Google Inc.",
  maxTouchPoints: 0,
  userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
};

/** Has the page be on such a device. What it answers lays something over so much of its lower end. */
export function beOn({ size, ...says }: Device): (hidden: number) => void {
  sizePage(size);
  for (const [name, value] of Object.entries(says)) {
    Object.defineProperty(navigator, name, { value, configurable: true });
  }
  const seen = Object.assign(new EventTarget(), { scale: 1, height: size.height, offsetTop: 0 });
  Object.defineProperty(window, "visualViewport", { value: seen, configurable: true });
  Object.defineProperty(document.documentElement, "clientHeight", { value: size.height, configurable: true });
  return (hidden) => {
    seen.height = size.height - hidden;
    seen.dispatchEvent(new Event("resize"));
  };
}
