import type { PluginAction } from "./Access.ts";
import { describeAction, startsIn, unchanged } from "./accessWords.ts";
import type { Foreign } from "./accessWords.ts";
import { viaOf } from "./KeyUse.ts";
import type { KeyAsk, KeyUse } from "./KeyUse.ts";
import type { Ask } from "./Request.ts";
import { NAMESPACES } from "./Signed.ts";

// What leave for a key is asked for, for people.

type Approval = Extract<Ask, { readonly _tag: "Approval" }>;

/** What a key does, after "Allow the agent to". */
const wordsOf = (use: KeyUse, foreign: Foreign): string => {
  if (use._tag === "Opening") {
    const [file, ...others] = use.files;
    return file === undefined || others.length > 0 ? "decrypt a SOPS file" : `decrypt ${foreign(file)}`;
  }
  if (use._tag === "Unseen") {
    return `${use.does} something`;
  }
  if (use._tag === "Filling") {
    return `sign in to ${foreign(use.site)}`;
  }
  if (use._tag === "Signature") {
    return use.namespace === "git"
      ? "sign a commit"
      : use.namespace === "file"
        ? "sign a file"
        : use.namespace === NAMESPACES.plugin
          ? "sign a plugin"
          : `sign for ${foreign(use.namespace)}`;
  }
  const unnamed = use.hostKey === null ? "an unnamed host" : "an unknown host";
  return `sign in to ${use.host === null ? unnamed : foreign(use.host)} as ${foreign(use.user)}`;
};

const describeKeyUse = ({ ref, use }: Pick<KeyAsk, "ref" | "use">, foreign: Foreign): string =>
  `${[
    wordsOf(use, foreign),
    ...viaOf(use)
      .toReversed()
      .map((host) => `from ${foreign(host)}`),
  ].join(", ")} with ${foreign(ref)}`;

/** What the person has to know before they decide: who gets the signature may not be certain, or a yes may last. */
export function doubtOf(use: KeyUse, foreign: Foreign = unchanged): string | undefined {
  if (use._tag === "Opening") {
    const forGood = "It can then decrypt this file permanently, even after changes, until you run sops rotate.";
    return use.files.length === 0
      ? `Loft couldn't tell which file this is, so its contents won't be hidden in the output. ${forGood}`
      : forGood;
  }
  if (use._tag === "Filling") {
    return undefined;
  }
  if (use._tag === "Unseen") {
    return use.does === "open"
      ? "gpg doesn't say what. If you allow this, the command can decrypt anything with this key."
      : "gpg doesn't say what: a file, a commit, or trust in another key. If you allow this, the command can sign anything with this key.";
  }
  const last = use.via.at(-1);
  if (last !== undefined) {
    return `The request comes from ${foreign(last)}, which the command is signed in to.`;
  }
  if (use._tag === "Signature" || use.host !== null) {
    return undefined;
  }
  return use.hostKey === null
    ? "The SSH program there doesn't say which host."
    : "Loft doesn't know this host. Compare its key before you allow this.";
}

/** The fingerprint of a host that only that is known of. */
export const strangeKeyOf = (use: KeyUse): string | undefined =>
  use._tag === "SignIn" && use.host === null ? (use.hostKey ?? undefined) : undefined;

/** The files that it may be, if they are several: one is named where leave is asked for. */
export const filesOf = (use: KeyUse): ReadonlyArray<string> =>
  use._tag === "Opening" && use.files.length > 1 ? use.files : [];

/** What leave is asked for, after "Allow the agent to". */
export const describeApproval = (
  { action, key }: Approval,
  actions: ReadonlyArray<PluginAction>,
  foreign: Foreign = unchanged,
): string => (key === undefined ? describeAction(action, actions, foreign) : describeKeyUse(key, foreign));

/** All that an approval says beside the agent's own words. */
export function wordsOfApproval(approval: Approval, actions: ReadonlyArray<PluginAction>, foreign: Foreign) {
  const { key, about, folders, doubt, asked, signUp } = approval;
  const written = (text: string | undefined) => (text === undefined ? undefined : foreign(text));
  return {
    does: describeApproval(approval, actions, foreign),
    about: folders === undefined ? written(about) : undefined,
    startsIn: folders === undefined ? undefined : startsIn(folders, foreign),
    account:
      signUp === undefined
        ? []
        : ([
            ["User name", foreign(signUp.username)],
            signUp.isPasskey === true ? ["Passkey", "new"] : ["Password", `new, ${signUp.length} characters`],
            ["Saved as", foreign(signUp.keptAs)],
          ] as ReadonlyArray<readonly [name: string, value: string]>),
    // That of a tool names what others have named.
    doubt: key === undefined ? written(doubt) : doubtOf(key.use, foreign),
    unsure: written(asked?.unsure),
    hostKey: written(key === undefined ? undefined : strangeKeyOf(key.use)),
    files: key === undefined ? [] : filesOf(key.use).map(foreign),
    at: written(key?.at),
  };
}
