import type { CredentialKind } from "@loft/domain/Credential";
import { expect, it } from "vite-plus/test";

import { enteredAs, NEW_LOGIN, NEW_PAIR, NEW_TOKEN, valueOf } from "./credentialEntered.ts";

const typedIn = (values: Readonly<Record<string, string>>) => (field: string) => values[field] ?? "";
const value = (kind: CredentialKind, values: Readonly<Record<string, string>>) => valueOf(kind, typedIn(values));

it("takes the space around what was pasted away, but none of a password", () => {
  expect(value("secret", { value: " abc\n" })).toEqual({ _tag: "Secret", value: "abc" });
  expect(value("login", { username: " mira ", password: " pier 9 " })).toEqual({
    _tag: "Login",
    username: "mira",
    password: " pier 9 ",
  });
  expect(value("gpg", { privateKey: "key\n", passphrase: " " })).toEqual({
    _tag: "Gpg",
    privateKey: "key",
    passphrase: " ",
  });
});

it("knows what was left empty", () => {
  for (const kind of ["secret", "login", "oauth", "ssh", "age", "gpg"] as const) {
    expect(value(kind, {})).toBeUndefined();
  }
  expect(value("gpg", { privateKey: "key" })).toEqual({ _tag: "Gpg", privateKey: "key", passphrase: null });
  expect(value("oauth", { accessToken: "a" })).toEqual({
    _tag: "OAuth",
    accessToken: "a",
    refreshToken: null,
    expiresAt: null,
  });
});

it("says which half is missing, as the place calls it", () => {
  expect(() => value("login", { username: "mira" })).toThrow("Enter both the user name and the password");
  expect(() => valueOf("login", typedIn({ password: "x" }), { username: "email", password: "key" })).toThrow(
    "Enter both the email and the key",
  );
  expect(() => value("oauth", { refreshToken: "r" })).toThrow("Enter the access token too");
});

it("makes a new one of what was entered, unless its name is taken or nothing was", () => {
  const entering = { label: "Credential", typed: typedIn({ value: "abc" }), name: "deploy", taken: new Set(["token"]) };
  expect(enteredAs(NEW_TOKEN, entering)).toEqual({
    _tag: "New",
    name: "deploy",
    kind: "secret",
    value: { _tag: "Secret", value: "abc" },
  });
  // The server makes a pair, so there is nothing to enter.
  expect(enteredAs(NEW_PAIR, { ...entering, typed: typedIn({}) })).toEqual({
    _tag: "New",
    name: "deploy",
    kind: "ssh",
    value: { _tag: "NewSsh" },
  });
  expect(() => enteredAs(NEW_TOKEN, { ...entering, name: "token" })).toThrow("the keychain has token already");
  expect(() => enteredAs(NEW_LOGIN, entering)).toThrow("Credential: there is nothing entered");
});
