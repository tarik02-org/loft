import type { FieldsInput, FieldsSeen } from "../fields.ts";

/**
 * Looks for the fields of a page that a login is for, or fills them in if it is given what with, and answers with those that
 * have something now. It is not called here: its text is run in pages, so it can use nothing from outside of itself.
 */
export function loginFields(_page: Element, { filling }: FieldsInput): FieldsSeen {
  type Root = Document | ShadowRoot;

  /** Also those within components. */
  const inputsIn = (root: Root): ReadonlyArray<HTMLInputElement> =>
    [...root.querySelectorAll("*")].flatMap((el) =>
      el instanceof HTMLInputElement ? el : el.shadowRoot === null ? [] : inputsIn(el.shadowRoot),
    );
  const isShown = (el: Element) => {
    const { width, height } = el.getBoundingClientRect();
    return width > 1 && height > 1 && el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  };

  const autocomplete = (el: HTMLInputElement) => (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
  const labelsOf = (el: HTMLInputElement) => [...(el.labels ?? [])].map((one) => one.textContent);
  /** All that tells what a field is for. */
  const wordsOf = (el: HTMLInputElement) =>
    [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), ...labelsOf(el)]
      .join(" ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/[_\-\s]+/g, " ")
      .toLowerCase();
  /** What a person calls it. */
  const labelOf = (el: HTMLInputElement) =>
    (labelsOf(el).join(" ").trim() || el.getAttribute("aria-label") || el.placeholder || el.name || el.type)
      .replace(/\s+/g, " ")
      .slice(0, 60);

  const isText = (el: HTMLInputElement) => ["text", "email", "tel", "number", ""].includes(el.type);
  const isCode = (el: HTMLInputElement) =>
    autocomplete(el).includes("one-time-code") ||
    ((isText(el) || el.type === "password") &&
      /\b(otp|totp|2fa|mfa)\b|one ?time (code|pass)|(verification|security|authenticat\w*|digit) code|two ?factor/.test(
        wordsOf(el),
      ));
  const isName = (el: HTMLInputElement) =>
    !/newsletter|subscribe|search/.test(wordsOf(el)) &&
    (el.type === "email" ||
      autocomplete(el).some((word) => word === "username" || word === "email") ||
      /user|login|mail|account|identifier|phone/.test(wordsOf(el)));
  const isCurrent = (el: HTMLInputElement) =>
    autocomplete(el).includes("current-password") || /current|\bold\b|existing/.test(wordsOf(el));
  const isNew = (el: HTMLInputElement) =>
    !isCurrent(el) && (autocomplete(el).includes("new-password") || /\bnew\b/.test(wordsOf(el)));
  const isRepeated = (el: HTMLInputElement) => /confirm|repeat|again|re ?(type|enter)/.test(wordsOf(el));

  const inputs = inputsIn(document).filter((el) => isShown(el) && !el.disabled && !el.readOnly);
  const codes = inputs.filter(isCode);
  const forms = [
    ...Map.groupBy(
      inputs.filter((el) => el.type === "password" && !codes.includes(el)),
      (el) => el.form,
    ).values(),
  ];
  // A page may have one to sign in and one for a new account.
  const inForm = forms.find((all) => all.length === 1 && !all.some(isNew)) ?? forms[0] ?? [];
  const [first, second] = inForm;
  /** Without a word of it: the password that there is, the new one, and that again. */
  const isFirstCurrent = (el: HTMLInputElement) =>
    second === undefined
      ? !isNew(el) && !isRepeated(el)
      : inForm.length > 2 || (isNew(second) && !isNew(el) && !isRepeated(second));
  const current = inForm.some(isCurrent) ? inForm.filter(isCurrent) : inForm.slice(0, 1).filter(isFirstCurrent);
  const fresh = inForm.filter((el) => !current.includes(el));
  const beside = inputs.filter(
    (el) =>
      isText(el) &&
      !codes.includes(el) &&
      (first === undefined ||
        (el.form === first.form && (el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)),
  );
  const names = beside.filter(isName);
  const name =
    names.find((el) => autocomplete(el).includes("username")) ??
    // Without a password beside it, a field for a name may be for anything.
    (first === undefined ? (names.length === 1 ? names[0] : undefined) : (names.at(-1) ?? beside.at(-1)));

  const put = (el: HTMLInputElement, value: string) => {
    el.focus();
    // Not by the element's own property, which frameworks make their own to tell who changes it.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, composed: true, inputType: "insertText" }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const seen = {
    url: location.href,
    title: document.title,
    username: name !== undefined,
    password: inForm.length > 0,
    longest: fresh.reduce<number | null>(
      (least, { maxLength }) => (maxLength > 0 ? Math.min(maxLength, least ?? maxLength) : least),
      null,
    ),
    code: codes.length > 0,
    fields: inputs
      .filter((el) => isText(el) || el.type === "password")
      .map(labelOf)
      .slice(0, 10),
  };
  if (filling === undefined) {
    return seen;
  }
  // The person may have taken long to answer, and the page has gone on since.
  const isHere = location.origin === filling.origin;
  const { username = "", password = "", before, code = "" } = isHere ? filling : {};
  const filled = {
    username: name !== undefined && username !== "",
    password: seen.password && password !== "",
    code: seen.code && code !== "",
  };
  if (name !== undefined && filled.username) {
    put(name, username);
  }
  if (filled.password) {
    for (const el of current) {
      put(el, fresh.length > 0 && before !== undefined ? before : password);
    }
    // Beside the password that there is, only one that was made for this is new.
    for (const el of current.length === 0 || before !== undefined ? fresh : []) {
      put(el, password);
    }
  }
  if (filled.code) {
    const boxes = codes.filter((el) => el.maxLength === 1);
    const parts = boxes.length >= code.length ? code.split("") : [code];
    const into = parts.length === 1 ? codes : boxes;
    for (const [index, part] of parts.entries()) {
      const el = into[index];
      if (el !== undefined) {
        put(el, part);
      }
    }
  }
  return { ...seen, ...filled };
}
