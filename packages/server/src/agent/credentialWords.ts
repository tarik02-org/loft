import type { OfferedCredential } from "../credentials/offered.ts";

const TOKEN = "A token is the value of the variable.";
/** What a command has of a credential in the variable that it is given with. Said where one is named, and not before. */
const USES: Readonly<Record<OfferedCredential["kind"], string>> = {
  secret: TOKEN,
  oauth: TOKEN,
  login:
    "A login gives its password, and its user name in the same variable with `_USERNAME`; if it has codes that change, the one of now with `_CODE`, which is good for half a minute.",
  ssh: "An SSH key gives its public key. The command signs with the key itself through `SSH_AUTH_SOCK`, which is set. The person may be asked as it signs in somewhere, by the host: then it waits, so give it no short `timeout`. If the host has hung up by the time they say yes, run it again, and they are not asked again.",
  age: "An age key gives its public key. `sops` opens files with the key itself, which it finds through `SOPS_KEYSERVICE`: the person is asked for each file. What it opened is hidden in what the command prints, but for short values.",
  gpg: "A GPG key gives its fingerprint. `GNUPGHOME` is set to a home where `gpg` signs and opens with it: the person is asked, and their own secret keys there are out of reach for that command.",
};

/** How credentials of these kinds are used with the `credentials` of `bash`. */
export const usesOf = (kinds: ReadonlyArray<OfferedCredential["kind"]>): string =>
  [...new Set(kinds.map((kind) => USES[kind]))].join("\n");
