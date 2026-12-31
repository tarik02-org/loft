// What all places have that run JavaScript, or are given: `env.d.ts` of `@loft/client` has more of it. A plugin whose
// client's half needs this names the file in the project of that.

declare class URL {
  constructor(address: string, base?: string | URL);
  static parse(address: string, base?: string | URL): URL | null;
  static canParse(address: string, base?: string | URL): boolean;
  readonly hash: string;
  readonly host: string;
  readonly hostname: string;
  readonly port: string;
  readonly href: string;
  readonly origin: string;
  readonly pathname: string;
  readonly protocol: string;
  readonly search: string;
}

declare const crypto: { readonly randomUUID: () => `${string}-${string}-${string}-${string}-${string}` };
