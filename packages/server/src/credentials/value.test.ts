import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { CredentialValue } from "./value.ts";

const decodeValue = Schema.decodeUnknownSync(CredentialValue);
const encodeValue = Schema.encodeSync(CredentialValue);

const TOKENS = { accessToken: "a", refreshToken: "r", expiresAt: 5 };
const GRANT = {
  service: "octo",
  address: "https://octo.example",
  tokenUrl: "https://octo.example/token",
  clientId: "loft",
  secretIn: "post",
  rotates: true,
};
const ORIGIN = {
  issuer: "https://auth.example",
  clientId: "loft",
  clientSecret: "s",
  authMethod: null,
  redirectUrl: "https://loft.example/back",
  scope: null,
  resource: null,
};
/** As they are sealed since there are credentials: other versions of Loft read them too. */
const KEPT = {
  "of nobody": { _tag: "OAuth", ...TOKENS },
  "of a service": { _tag: "OAuth", ...TOKENS, grant: GRANT },
  "of a service, which is over": { _tag: "OAuth", ...TOKENS, refreshToken: null, grant: GRANT, over: "Sign in again." },
  "of an MCP server": { _tag: "OAuth", ...TOKENS, origin: ORIGIN },
  "a secret": { _tag: "Secret", value: "v" },
  "a login": { _tag: "Login", username: "u", password: "p" },
  "an SSH key": { _tag: "Ssh", privateKey: "k", publicKey: "p" },
  "an age key": { _tag: "Age", identity: "i", recipient: "r" },
  "a GPG key": { _tag: "Gpg", privateKey: "k", publicKey: "p", fingerprint: "f" },
};

it("keeps values as they have always been kept, and knows who renews a token", () => {
  const read = Object.entries(KEPT).map(([name, kept]) => [name, decodeValue(kept)] as const);
  expect(Object.fromEntries(read.map(([name, value]) => [name, encodeValue(value)]))).toStrictEqual(KEPT);
  expect(read.flatMap(([, value]) => (value._tag === "OAuth" ? [value.renewal] : []))).toEqual([
    { _tag: "Nobody" },
    { _tag: "Service", grant: GRANT, over: null },
    { _tag: "Service", grant: GRANT, over: "Sign in again." },
    { _tag: "McpServer", origin: { ...ORIGIN, clientSecret: Redacted.make("s") } },
  ]);
});
