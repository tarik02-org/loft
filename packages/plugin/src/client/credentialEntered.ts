import type { CredentialKind, CredentialRef } from "@loft/domain/Credential";
import type { NewValue } from "@loft/domain/Keychain";

// What somebody enters for a new credential, and what is made of it, whatever the fields are drawn with.

/** What the place that asks calls the parts of a value. */
export interface ValueWords {
  readonly value?: string;
  readonly username?: string;
  readonly password?: string;
}

/** A way to enter one: what it is, and what the place that asks for it calls its parts. */
export type NewWay = {
  readonly id: string;
  readonly title: string;
  readonly words?: ValueWords;
} & (
  | { readonly kind: Exclude<CredentialKind, "oauth">; readonly isPair?: false }
  /** The server makes it. */
  | { readonly kind: "ssh"; readonly isPair: true }
);

export const NEW_TOKEN: NewWay = { id: "token", title: "New token", kind: "secret", words: { value: "Token" } };
export const NEW_TEXT: NewWay = { id: "text", title: "New token", kind: "secret" };
export const NEW_LOGIN: NewWay = { id: "login", title: "New login", kind: "login" };
export const NEW_PAIR: NewWay = { id: "pair", title: "New key pair", kind: "ssh", isPair: true };
export const NEW_PRIVATE_KEY: NewWay = { id: "key", title: "New private key", kind: "ssh" };
export const NEW_GPG_KEY: NewWay = { id: "gpg", title: "New GPG key", kind: "gpg" };
export const NEW_AGE_KEY: NewWay = { id: "age", title: "New age key", kind: "age" };

/** What was chosen, before anything is made. */
export type Entered =
  | { readonly _tag: "Stored"; readonly ref: CredentialRef; readonly kind: CredentialKind }
  | { readonly _tag: "New"; readonly name: string; readonly kind: CredentialKind; readonly value: NewValue };

/** What is in a field, by its name and as it was typed: a password may begin or end with a space. */
export type Typed = (field: string) => string;

/** What the fields say the value is; nothing if they were left empty. */
export function valueOf(kind: CredentialKind, typed: Typed, words: ValueWords = {}): NewValue | undefined {
  const said = (field: string) => typed(field).trim();
  switch (kind) {
    case "secret": {
      const value = said("value");
      return value === "" ? undefined : { _tag: "Secret", value };
    }
    case "login": {
      const [username, password] = [said("username"), typed("password")];
      if (username === "" && password === "") {
        return undefined;
      }
      if (username === "" || password === "") {
        const { username: name = "user name", password: secret = "password" } = words;
        throw new Error(`Enter both the ${name} and the ${secret}`);
      }
      return { _tag: "Login", username, password };
    }
    case "oauth": {
      const [accessToken, refreshToken, expires] = [said("accessToken"), said("refreshToken"), said("expires")];
      if (accessToken === "" && (refreshToken !== "" || expires !== "")) {
        throw new Error("Enter the access token too");
      }
      return accessToken === ""
        ? undefined
        : {
            _tag: "OAuth",
            accessToken,
            refreshToken: refreshToken === "" ? null : refreshToken,
            expiresAt: expires === "" ? null : new Date(expires).getTime(),
          };
    }
    case "ssh": {
      const privateKey = said("privateKey");
      return privateKey === "" ? undefined : { _tag: "Ssh", privateKey };
    }
    case "age": {
      const identity = said("identity");
      return identity === "" ? undefined : { _tag: "Age", identity };
    }
    case "gpg": {
      const [privateKey, passphrase] = [said("privateKey"), typed("passphrase")];
      return privateKey === ""
        ? undefined
        : { _tag: "Gpg", privateKey, passphrase: passphrase === "" ? null : passphrase };
    }
  }
}

interface Entering {
  /** What the credential is called where it is asked for. */
  readonly label: string;
  readonly typed: Typed;
  /** What the new one is to be called. */
  readonly name: string;
  /** Names that others have. */
  readonly taken: ReadonlySet<string>;
}

/** A new one, as it was entered in one of the ways. It throws what is wrong with it, for the person. */
export function enteredAs(
  { kind, isPair = false, words }: NewWay,
  { label, typed, name, taken }: Entering,
): Extract<Entered, { readonly _tag: "New" }> {
  const value: NewValue | undefined = isPair ? { _tag: "NewSsh" } : valueOf(kind, typed, words);
  if (value === undefined) {
    throw new Error(`${label}: there is nothing entered`);
  }
  if (taken.has(name)) {
    throw new Error(`${label}: the keychain has ${name} already. Choose it, or give this one another name.`);
  }
  return { _tag: "New", name, kind, value };
}
