import { DARK } from "@loft/ui/wornMarks";

import { entryOf, KEPT_AS, MISSING } from "../src/connection/reloads.ts";
import type { Reload } from "../src/connection/reloads.ts";

// While one server takes the place of another, the page may be from one of them, and its files asked of the other, which
// does not have them. Then nothing else of the app runs: `src/main.tsx` does not begin without its style either.

const MOST = 3;
const WITHIN_MS = 60_000;

const mayLoadAgain = (missing: string): boolean => {
  try {
    sessionStorage.setItem(MISSING, missing);
    const reloads: ReadonlyArray<Reload> = JSON.parse(sessionStorage.getItem(KEPT_AS) ?? "[]");
    const now = { version: entryOf(document) ?? "", at: Date.now() };
    const recent = reloads.filter(({ version, at }) => version === now.version && now.at - at < WITHIN_MS);
    if (recent.length >= MOST) {
      return false;
    }
    sessionStorage.setItem(KEPT_AS, JSON.stringify([...reloads, now]));
    return true;
  } catch {
    // Without a count it could go on without end.
    return false;
  }
};

const say = () => {
  const text = document.createElement("p");
  text.textContent = "Loft's server isn't responding";
  const button = document.createElement("button");
  button.textContent = "Try again";
  button.addEventListener("click", () => {
    window.location.reload();
  });
  const cover = document.createElement("div");
  cover.setAttribute("role", "alert");
  // As `Trouble` has it.
  cover.innerHTML =
    '<svg aria-hidden="true" viewBox="176 128 168 256" fill="currentColor" style="height:clamp(40px,min(26svh,36vw),144px);margin-bottom:12px;opacity:.12"><path d="M176 128h56v200h112v56H176z"/></svg>';
  cover.append(text, button);
  // No style sheet is there for sure.
  Object.assign(cover.style, {
    position: "fixed",
    inset: "0",
    zIndex: "1000",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "12px",
    font: "14px system-ui, sans-serif",
    colorScheme: document.documentElement.hasAttribute(DARK) ? "dark" : "light",
    background: "Canvas",
    color: "CanvasText",
  });
  Object.assign(button.style, { font: "inherit", padding: "4px 12px" });
  document.body.append(cover);
};

/** Of what the page cannot do without: its script and its style. */
const fileOf = (target: EventTarget | null): string | null =>
  target instanceof Element && target.matches("script[type=module], link[rel=stylesheet]")
    ? (target.getAttribute("src") ?? target.getAttribute("href"))
    : null;

let isSeen = false;
const look = ({ target }: Event) => {
  const missing = fileOf(target);
  if (isSeen || missing?.includes("/assets/") !== true) {
    return;
  }
  isSeen = true;
  window.setTimeout(() => {
    if (mayLoadAgain(missing)) {
      window.location.reload();
    } else {
      say();
    }
  }, 1000);
};
// Such an event does not come up to the window, but goes down from there.
window.addEventListener("error", look, true);
// What is asked for later, `src/connection/upgrade.ts` looks after.
window.addEventListener("load", () => {
  window.removeEventListener("error", look, true);
});
