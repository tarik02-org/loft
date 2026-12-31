/**
 * Shapes that services give their tokens so that they can be recognized. Only what is a secret for certain: a hash or
 * an ID that is long and random is none.
 *
 * Each is looked for in whole messages. So what may begin anywhere has an end in sight: without one, each of its many
 * beginnings would read the rest of a long text.
 */
const SHAPES: ReadonlyArray<readonly [what: string, shape: RegExp]> = [
  ["a private key", /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/],
  ["an age key", /\bAGE-SECRET-KEY-(?:PQ-)?1[0-9A-Z]{50,}/i],
  ["a token of GitHub", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ["a token of GitLab", /\bgl(?:pat|dt|rt|cbt|ptt|ft|soat|oas|agent|imt)-[A-Za-z0-9_-]{20,}/],
  ["a key of Anthropic", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["an API key", /\bsk-[A-Za-z0-9_-]{0,200}?[A-Za-z0-9]{20}[A-Za-z0-9_-]*/],
  ["a key of AWS", /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/],
  ["a key of Google", /\bAIza[A-Za-z0-9_-]{35}/],
  ["a token of Google", /\b(?:ya29\.[A-Za-z0-9_-]{20,}|GOCSPX-[A-Za-z0-9_-]{20,})/],
  ["a token of Slack", /\bxox[abeoprs]-[A-Za-z0-9-]{10,}|\bxapp-\d-[A-Za-z0-9-]{10,}/],
  ["a webhook of Slack", /\bhooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/],
  ["a key of Stripe", /\b(?:[rs]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/],
  ["a token of npm", /\bnpm_[A-Za-z0-9]{36}/],
  ["a token of PyPI", /\bpypi-[A-Za-z0-9_-]{50,}/],
  ["a token of Atlassian", /\bAT[AC]TT3[A-Za-z0-9_=-]{50,}/],
  ["a token of Hugging Face", /\bhf_[A-Za-z0-9]{30,}/],
  ["a token of DigitalOcean", /\bdo[opr]_v1_[a-f0-9]{64}/],
  ["a key of SendGrid", /\bSG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{40,}/],
  ["a key of Linear", /\blin_(?:api|oauth)_[A-Za-z0-9]{32,}/],
  ["a token of a Telegram bot", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}/],
  ["a token of Loft", /\bloft_[A-Za-z0-9_-]{43}/],
  ["a signed token (JWT)", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}/],
  // Variables and placeholders are how an address is written down without its password.
  [
    "an address with a password in it",
    /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/?#@]*:(?![$<{*[%]|(?:password|pass|pw|xxx+|\.{3})@)[^\s/?#@]+@/i,
  ],
];

export interface EvidentSecret {
  /** In words: `a token of GitHub`. */
  readonly what: string;
  readonly value: string;
}

export interface FoundSecret extends EvidentSecret {
  readonly start: number;
  readonly end: number;
}

/** Shapes that are only a part of the secret: its beginning, or an address around it. */
const IN_PART: ReadonlySet<string> = new Set([
  "a private key",
  "an address with a password in it",
  "a webhook of Slack",
]);

/** The first secret that is as a whole in a text, for who may have it out of there. */
export function evidentSecretIn(text: string): EvidentSecret | undefined {
  for (const [what, shape] of SHAPES) {
    const value = IN_PART.has(what) ? undefined : shape.exec(text)?.[0];
    if (value !== undefined) {
      return { what, value };
    }
  }
  return undefined;
}

const EACH = SHAPES.map(([, shape]) => new RegExp(shape, `${shape.flags}g`));
/** The text with stars in the place of each. */
export const hideEvident = (text: string): string => EACH.reduce((left, shape) => left.replaceAll(shape, "***"), text);

/** What secret is evidently in a text, in words and without the secret itself; nothing if none is. */
export const evidentSecret = (text: string): string | undefined => SHAPES.find(([, shape]) => shape.test(text))?.[0];

const PEM_END = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g;
const FULL_SHAPES: ReadonlyArray<readonly [what: string, shape: RegExp]> = SHAPES.map(([what, shape]) => {
  if (what === "a webhook of Slack") {
    return [what, /(?:https?:\/\/)?hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]{20,}/g];
  }
  if (what === "an address with a password in it") {
    return [
      what,
      /\b[a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/?#@]*:(?![$<{*[%]|(?:password|pass|pw|xxx+|\.{3})@)[^\s/?#@]+@[^\s"'<>]*/gi,
    ];
  }
  return [what, new RegExp(shape, `${shape.flags}g`)];
});

/** All evident secrets found in `text`, non-overlapping, in order of appearance. */
export function evidentSecretsIn(text: string): ReadonlyArray<FoundSecret> {
  const candidates: Array<FoundSecret> = [];
  for (const [what, shape] of FULL_SHAPES) {
    shape.lastIndex = 0;
    for (let match = shape.exec(text); match !== null; match = shape.exec(text)) {
      const start = match.index;
      let end = start + match[0].length;
      if (what === "a private key") {
        PEM_END.lastIndex = end;
        const closing = PEM_END.exec(text);
        if (closing !== null) {
          end = closing.index + closing[0].length;
          shape.lastIndex = end;
        }
      }
      candidates.push({ what, value: text.slice(start, end), start, end });
    }
  }
  if (candidates.length <= 1) {
    return candidates;
  }
  candidates.sort((one, other) => one.start - other.start || other.end - one.end);
  const kept: Array<FoundSecret> = [];
  let cursor = 0;
  for (const found of candidates) {
    if (found.start >= cursor) {
      kept.push(found);
      cursor = found.end;
    }
  }
  return kept;
}

/** Replaces each found secret in `text` with what `replace` returns for it. */
export function replaceEvidentSecrets(
  text: string,
  found: ReadonlyArray<FoundSecret>,
  replace: (secret: FoundSecret) => string,
): string {
  if (found.length === 0) {
    return text;
  }
  let result = "";
  let cursor = 0;
  for (const secret of found) {
    result += text.slice(cursor, secret.start) + replace(secret);
    cursor = secret.end;
  }
  return result + text.slice(cursor);
}
