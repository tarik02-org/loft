const CARD = "data-card";
export const CARDED = `[${CARD}]`;

/** Has a card of a thread or a project come beside an element as somebody points at it. The app draws that. */
export const carded = (kind: "project" | "thread", id: string) => ({ [CARD]: `${kind}:${id}` });

/** What the card of an element is of. */
export function cardOf(element: Element): { readonly kind: "project" | "thread"; readonly id: string } | undefined {
  const [, kind, id] = /^(project|thread):(.+)$/s.exec(element.getAttribute(CARD) ?? "") ?? [];
  return id !== undefined && (kind === "project" || kind === "thread") ? { kind, id } : undefined;
}
