import * as Redacted from "effect/Redacted";
import ssh2 from "ssh2";
import type { ParsedKey } from "ssh2";

import type { CredentialValue } from "./value.ts";

type SshValue = Extract<CredentialValue, { readonly _tag: "Ssh" }>;

const lineOf = (key: ParsedKey, comment: string) =>
  `${key.type} ${key.getPublicSSH().toString("base64")} ${key.comment === "" ? comment : key.comment}`;

/** The key in a text, or why there is none to work with. */
export function readKey(privateKey: string): ParsedKey | Error {
  // What is pasted often lacks the last break of line, or has those of Windows.
  const parsed = ssh2.utils.parseKey(`${privateKey.trim().replaceAll("\r\n", "\n")}\n`);
  if (parsed instanceof Error) {
    return new Error(
      `${parsed.message}. OpenSSH's format without a passphrase is needed: \`ssh-keygen -p -N "" -f <a copy of the key>\` makes it.`,
    );
  }
  return parsed.isPrivateKey() ? parsed : new Error("This is a public key, and the private one is needed");
}

/** A person's own key with its public half, or why it cannot be used. `comment` is for one that has none. */
export function importKey(privateKey: string, comment: string): SshValue | Error {
  const key = readKey(privateKey);
  return key instanceof Error
    ? key
    : { _tag: "Ssh", privateKey: Redacted.make(privateKey), publicKey: lineOf(key, comment) };
}

export function generateKey(comment: string): SshValue {
  const made = ssh2.utils.generateKeyPairSync("ed25519", { comment });
  return { _tag: "Ssh", privateKey: Redacted.make(made.private), publicKey: made.public };
}
