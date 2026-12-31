import { credentialNameOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { Select } from "@loft/ui/select";

import type { KeysThere } from "../Clone.ts";

interface KeyNeededProps {
  /** Who was refused, and by whom. */
  readonly says: string;
  /** Nothing while it is not known. */
  readonly there: KeysThere | undefined;
  readonly chosen: CredentialRef | undefined;
  readonly onChoose: (ref: CredentialRef) => void;
  /** Takes the address at which an account of the person signs in, if one is on that host. */
  readonly onHttps: (() => void) | undefined;
}

/** What to do where a host lets in none of the SSH keys of an environment: another key, or another way. */
export function KeyNeeded({ says, there, chosen, onChoose, onHttps }: KeyNeededProps) {
  const goTo = useGoTo();
  const start = useStart();
  if (there === undefined || !there.canBeGiven) {
    return (
      <>
        <p className="min-w-0 flex-1 text-xs wrap-anywhere">
          {says}
          {there !== undefined && " Loft can't provide an SSH key there."}
          {there !== undefined && onHttps !== undefined && " With https, your account is used."}
        </p>
        {there !== undefined && onHttps !== undefined && (
          <Button size="xs" variant="outline" onClick={onHttps}>
            Use https
          </Button>
        )}
      </>
    );
  }
  if (there.keys.length === 0) {
    return (
      <>
        <p className="min-w-0 flex-1 text-xs wrap-anywhere">{says} The keychain has no key for its zones either.</p>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            start(goTo.settings("keychain"));
          }}
        >
          Keychain
        </Button>
      </>
    );
  }
  return (
    <>
      <p className="min-w-0 flex-1 text-xs wrap-anywhere">{says} Choose a key from the keychain:</p>
      <Select
        aria-label="SSH key"
        className="w-40 shrink-0"
        value={chosen ?? null}
        options={there.keys.map(({ ref }) => [ref, credentialNameOf(ref)] as const)}
        onChange={onChoose}
      />
    </>
  );
}
