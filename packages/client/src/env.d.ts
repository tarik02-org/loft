// What all places have that run JavaScript, or are given: browsers, Node and React Native. All else that differs between
// them is in `connection/place.ts`.

declare const crypto: { readonly randomUUID: () => string };
declare const performance: { readonly now: () => number };
declare const console: Readonly<Record<"error" | "info" | "warn", (...said: ReadonlyArray<unknown>) => void>>;
declare class TextEncoder {
  encode(text: string): Uint8Array;
}
declare class AbortController {
  readonly signal: AbortSignal;
  abort(): void;
}
interface AbortSignal {
  readonly aborted: boolean;
}
declare class URL {
  constructor(address: string);
  static parse(address: string): URL | null;
  readonly host: string;
  readonly hostname: string;
  readonly href: string;
  readonly protocol: string;
}
