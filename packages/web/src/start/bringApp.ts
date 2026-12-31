import { kindOf, placeNow } from "#/start/plan.ts";

/**
 * Fetches all that the app begins with, and what the page at this address needs, and runs nothing of it. The page names
 * these files (`build/halves.ts`) without asking for them, as who is not signed in needs none.
 */
export function bringApp(): void {
  const { path, isPhone } = placeNow();
  const kinds = new Set(["", kindOf(path, isPhone)]);
  for (const link of document.querySelectorAll<HTMLLinkElement>("link[data-inside]")) {
    if (kinds.has(link.dataset["inside"] ?? "")) {
      link.rel = "modulepreload";
    }
  }
}
