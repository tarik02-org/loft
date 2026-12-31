/** What has the focus until the field that is meant is there. */
let standIn: { readonly field: HTMLInputElement; readonly before: HTMLElement | null } | undefined;
/** What was typed into it, and nobody has taken. */
let typed = "";

/** What has the focus, or had it before a field that stands in for another one. */
export function focused(): HTMLElement | null {
  const active = document.activeElement;
  if (standIn !== undefined && active === standIn.field) {
    return standIn.before;
  }
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/** Gives the focus back if the field that is meant has not come. */
export function letKeyboardGo(): void {
  const gone = standIn;
  standIn = undefined;
  if (gone === undefined) {
    return;
  }
  typed = gone.field.value;
  if (document.activeElement === gone.field) {
    gone.before?.focus({ preventScroll: true });
  }
  gone.field.remove();
}

/** For the field that is meant, as it gets the focus: what was typed before it was there. */
export function takeTyped(): string {
  const taken = typed;
  typed = "";
  return taken;
}

/**
 * To be called as somebody opens something to write in that may take a moment to come. What they type by then is not to
 * go to where they were: `takeTyped` has it.
 */
export function holdKeys(label: string): void {
  if (standIn !== undefined) {
    return;
  }
  typed = "";
  const field = document.createElement("input");
  field.setAttribute("aria-label", label);
  // At the top, where no keyboard comes, or the page would be moved for it. A smaller text would have it made larger.
  field.style.cssText =
    "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none";
  standIn = { field, before: focused() };
  field.addEventListener("blur", letKeyboardGo);
  document.body.append(field);
  field.focus({ preventScroll: true });
}

/**
 * The same within a touch. An iPhone or iPad brings its keyboard only for a field that gets the focus within the touch
 * itself, and a dialog comes later; from one field to the next the keyboard stays.
 */
export function bringKeyboard(label: string): void {
  if (window.matchMedia("(pointer: coarse)").matches) {
    holdKeys(label);
  }
}
