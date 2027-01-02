import { CredentialRef } from "@loft/domain/Credential";
import * as Schema from "effect/Schema";

export class RepositoryFailed extends Schema.TaggedError<RepositoryFailed>()("RepositoryFailed", {
  url: Schema.String,
  reason: Schema.Literals([
    "Private",
    "Refused",
    "HostKeyChanged",
    "NoRef",
    "TooLarge",
    "TooManyFiles",
    "TimedOut",
    "NotRun",
    "Unreadable",
  ]),
  /** The branch or tag that is not there, or what `git` said, without secrets. */
  detail: Schema.NullOr(Schema.String),
}) {
  override get message(): string {
    switch (this.reason) {
      case "Private":
        return "The repository is private or does not exist. Choose a credential that can read it.";
      case "Refused":
        return "The repository doesn't accept this credential.";
      case "HostKeyChanged":
        return "The host's SSH key has changed, so someone may be intercepting the connection. If the change is expected, remove its line from git_known_hosts in the data directory. Several servers on one database have it in the table known_hosts instead.";
      case "NoRef":
        return this.detail === null
          ? "The repository is empty."
          : `The repository has no branch or tag called ${this.detail}.`;
      case "TooLarge":
        return "The download would be larger than 100 MB.";
      case "TooManyFiles":
        return "The repository has too many files.";
      case "TimedOut":
        return "The repository took too long to respond.";
      case "NotRun":
        return "Loft's server couldn't run git.";
      case "Unreadable":
        return "Couldn't read the repository.";
    }
  }
}

/** The credential that was chosen for a repository cannot be used there. */
export class CredentialUnfit extends Schema.TaggedError<CredentialUnfit>()("CredentialUnfit", {
  ref: CredentialRef,
  reason: Schema.Literals(["Unavailable", "Locked", "NeedsSshKey", "NeedsLogin"]),
}) {
  override get message(): string {
    switch (this.reason) {
      case "Unavailable":
        return `${this.ref} can't be read.`;
      case "Locked":
        return `${this.ref} is locked. Unlock it in Settings.`;
      case "NeedsSshKey":
        return `This address needs an SSH key, and ${this.ref} isn't one.`;
      case "NeedsLogin":
        return `This address needs a token or a login, but ${this.ref} is an SSH key.`;
    }
  }
}
