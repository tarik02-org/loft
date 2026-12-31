import * as Schema from "effect/Schema";

import { CredentialRef } from "./Credential.ts";

// What a key does for a command, as far as it can be told from what it is asked for. Of an SSH key that is less than
// people may think: which repository it is about, and whether something is pulled or pushed, comes only after signing in.

/** Other hosts that a command has signed in to and that ask on from there, the first one first. */
const via = Schema.Array(Schema.String);

export const KeyUse = Schema.Union([
  /** Signing in to a host over SSH, also for Git. */
  Schema.TaggedStruct("SignIn", {
    user: Schema.String,
    /** Its name, where Loft knows its key. A command may call it anything, so that is not told here. */
    host: Schema.NullOr(Schema.String),
    /** The fingerprint of its key, which it has proven to have. None where the SSH program does not tell. */
    hostKey: Schema.NullOr(Schema.String),
    via,
  }),
  /** A signature of its own (`SSHSIG`). No host lets anybody in for it. `git` is for commits and tags. */
  Schema.TaggedStruct("Signature", { namespace: Schema.String, via }),
  /** Opening the key of a file of `sops`, which opens that file from then on. */
  Schema.TaggedStruct("Opening", {
    /** The fingerprint of the file's key as it is in the file. Copies have the same, and so have later versions. */
    fileKey: Schema.String,
    /** Files in reach of the command that have this key in them. None if Loft has found none. */
    files: Schema.Array(Schema.String),
  }),
  /** What `gpg` wants done, which sends only a number of what it is about. */
  Schema.TaggedStruct("Unseen", { does: Schema.Literals(["sign", "open"]) }),
  /** Filling in a login on a page, which Loft does itself. Only on one of its sites, whatever policies say. */
  Schema.TaggedStruct("Filling", {
    /** The host of the page, with its port if that is not the usual one; of a port of an environment, `port/<id>:5173`. */
    at: Schema.String,
    /** The same for people: `github.com`, `port 5173 of nimbus`. */
    site: Schema.String,
  }),
]);
export type KeyUse = typeof KeyUse.Type;

/** What a key may be used for, each with a leave of its own. */
export type KeyRole = "signIn" | "commits" | "files" | "decrypt" | "fill";

export const roleOf = (use: KeyUse): KeyRole => {
  switch (use._tag) {
    case "SignIn":
      return "signIn";
    case "Signature":
      return use.namespace === "git" ? "commits" : "files";
    case "Opening":
      return "decrypt";
    case "Unseen":
      return use.does === "open" ? "decrypt" : "files";
    case "Filling":
      return "fill";
  }
};

/** The hosts that it is asked for through. */
export const viaOf = (use: KeyUse): ReadonlyArray<string> =>
  use._tag === "SignIn" || use._tag === "Signature" ? use.via : [];

/** Whether it is not certain who gets the signature. Then a general leave does not count. */
export const isVague = (use: KeyUse): boolean => viaOf(use).length > 0 || (use._tag === "SignIn" && use.host === null);

/** Between the name of a key and what it is used for. No credential has it in its name. */
const FOR = ":";

/** What it is used for, in short: `git@github.com`, `signature/file`, `git@github.com via nas.home`, `sops/SHA256:…`, `gpg/open`, `fill/github.com`. */
export const placeOf = (use: KeyUse): string => {
  switch (use._tag) {
    case "SignIn":
      return [`${use.user}@${use.host ?? use.hostKey ?? "?"}`, ...use.via].join(" via ");
    case "Signature":
      return [`signature/${use.namespace}`, ...use.via].join(" via ");
    // Not by a name, which whoever runs the command can give to any file.
    case "Opening":
      return `sops/${use.fileKey}`;
    case "Unseen":
      return `gpg/${use.does}`;
    case "Filling":
      return `fill/${use.at}`;
  }
};

/** As requests name it: `loft/github-key:git@github.com`, `loft/release:signature/file`. */
export const keyTarget = (ref: CredentialRef, use: KeyUse): string => `${ref}${FOR}${placeOf(use)}`;

/** Whether it says enough to be allowed for good. */
export const canBeRemembered = (use: KeyUse): boolean => use._tag !== "SignIn" || use.hostKey !== null;

/** What the person is asked about a key, beside the action. */
export const KeyAsk = Schema.Struct({
  ref: CredentialRef,
  use: KeyUse,
  /** The environment where the command runs. */
  at: Schema.String,
});
export type KeyAsk = typeof KeyAsk.Type;

/** A commit or a tag of a command itself. */
export const COMMIT: KeyUse = { _tag: "Signature", namespace: "git", via: [] };
