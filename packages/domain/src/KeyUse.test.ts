import { expect, it } from "vite-plus/test";

import { CredentialRef } from "./Credential.ts";
import { canBeRemembered, keyTarget } from "./KeyUse.ts";
import type { KeyUse } from "./KeyUse.ts";

const ref = CredentialRef.make("loft/github-key");
const signIn = (more: Partial<Extract<KeyUse, { readonly _tag: "SignIn" }>> = {}): KeyUse => ({
  _tag: "SignIn",
  user: "git",
  host: "github.com",
  hostKey: "SHA256:abc",
  via: [],
  ...more,
});
const GITHUB = signIn();
const STRANGER = signIn({ host: null });
const FILE: KeyUse = { _tag: "Signature", namespace: "file", via: [] };

it("names what a key is used for as requests have it", () => {
  expect(keyTarget(ref, GITHUB)).toBe("loft/github-key:git@github.com");
  expect(keyTarget(ref, STRANGER)).toBe("loft/github-key:git@SHA256:abc");
  expect(keyTarget(ref, signIn({ host: null, hostKey: null }))).toBe("loft/github-key:git@?");
  expect(keyTarget(ref, signIn({ via: ["nas.home"] }))).toBe("loft/github-key:git@github.com via nas.home");
  // A signature for a name that looks like a place to sign in at is not that.
  expect(keyTarget(ref, { ...FILE, namespace: "git@github.com" })).toBe("loft/github-key:signature/git@github.com");
});

it("names a login by the site, and what gpg does not say by that", () => {
  const github: KeyUse = { _tag: "Filling", at: "github.com", site: "github.com" };
  expect(keyTarget(ref, github)).toBe("loft/github-key:fill/github.com");
  expect(keyTarget(ref, { _tag: "Unseen", does: "sign" })).toBe("loft/github-key:gpg/sign");
  expect(canBeRemembered(github)).toBe(true);
  expect(canBeRemembered(signIn({ host: null, hostKey: null }))).toBe(false);
});
