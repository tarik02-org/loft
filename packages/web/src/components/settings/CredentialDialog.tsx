import * as Effect from "effect/Effect";
import { OWN_STORE, plainRef } from "@loft/domain/Credential";
import type { StoreName, Credential, CredentialKind, CredentialRef, KeyKind } from "@loft/domain/Credential";
import type { ProjectId } from "@loft/domain/Project";
import type { Secret } from "@loft/domain/Secret";
import { NO_ZONE } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import { CREDENTIAL_NAME } from "@loft/domain/Keychain";
import { ValueFields, valueIn } from "@loft/plugin/kit/CredentialValue";
import { useState } from "react";

import { useHomeField } from "#/components/settings/keychain/useHomeField.tsx";
import { useLoginFields } from "#/components/settings/keychain/LoginFields.tsx";
import { useCreateCredential, usePublicKey, useUpdateCredential } from "@loft/client/queries/credentials";
import { useProjects, useStores } from "@loft/client/queries/lists";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Failed } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";

const KIND_NAMES: Readonly<Record<CredentialKind, string>> = {
  secret: "Token",
  login: "Login",
  oauth: "OAuth token",
  ssh: "SSH key",
  age: "age key",
  gpg: "GPG key",
};
const KINDS = (["secret", "login", "ssh", "age", "gpg", "oauth"] as const).map((id) => ({ id, name: KIND_NAMES[id] }));

/** What a vault can keep. The rest is Loft's alone. */
const IN_VAULTS: ReadonlySet<CredentialKind> = new Set(["secret", "login", "ssh"]);
const HOW = {
  secret: "Agents' commands use it by its name, without seeing it. You can show and copy it later.",
  pair: "The private key stays on Loft's server. You get the public key to copy.",
};

/** A secret that is a credential, and not of something else. */
export type StoredSecret = Secret & { readonly ref: CredentialRef };

interface New {
  /** What it begins with. */
  readonly first?: { readonly kind: CredentialKind; readonly zones?: Zones; readonly projectId?: ProjectId };
  readonly credential?: never;
  readonly secret?: never;
  readonly isConnection?: never;
}
interface Changed {
  readonly credential: Credential;
  /** What the keychain knows of a login. */
  readonly secret: StoredSecret;
  /** For one from signing in to a service, whose value is changed by signing in again. */
  readonly isConnection: boolean;
  readonly first?: never;
}
type CredentialDialogProps = (New | Changed) & { readonly onClose: () => void };

export function CredentialDialog({ credential, secret, first, isConnection = false, onClose }: CredentialDialogProps) {
  const create = useCreateCredential();
  const update = useUpdateCredential();
  const [kind, setKind] = useState<CredentialKind>(credential?.kind ?? first?.kind ?? "secret");
  const stores = useStores();
  const [chosenStore, setStore] = useState<StoreName>(OWN_STORE);
  const [chosenMaking, setMaking] = useState<boolean>();
  const home = useHomeField({
    first:
      first?.projectId !== undefined
        ? { _tag: "Project", projectId: first.projectId }
        : first?.zones && { _tag: "Zones", zones: first.zones },
  });
  const zones = useZonesField({ of: "ask", first: credential?.zones });
  const project = useProjects().find(({ id }) => id === credential?.projectId);
  const [made, setMade] = useState<Pick<PublicKeyProps, "credential" | "kind">>();
  const login = useLoginFields({ secret });
  // A key of GPG has names and signatures of others, so it is made where a person has the rest of it.
  const isMakeable = kind === "ssh" || kind === "age" || kind === "secret";
  // A pair is mostly made for Loft, and a token comes from somewhere.
  const making = chosenMaking ?? (credential === undefined && kind !== "secret");
  const isMade = isMakeable && making;
  const showsKey = isMade && kind !== "secret";
  const canChooseStore = credential === undefined && stores.length > 1 && IN_VAULTS.has(kind);
  const store = canChooseStore ? chosenStore : OWN_STORE;
  if (made !== undefined) {
    return (
      <Modal className={FORM_WIDTH} onClose={onClose}>
        <PublicKey {...made} onClose={onClose} />
      </Modal>
    );
  }
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      <ModalForm
        title={credential === undefined ? "New credential" : plainRef(credential.ref)}
        description={
          isConnection
            ? "To change its value, sign in again."
            : kind === "login"
              ? "Loft fills it in on its sites and gives it to commands. Agents never see the password."
              : "Commands can use it without agents seeing it."
        }
        onCancel={onClose}
        onSaved={() => {
          if (!showsKey) {
            onClose();
          }
        }}
        onSubmit={(form) => {
          const ofLogin = kind === "login" && !isConnection ? login.read(form) : undefined;
          const value = isConnection
            ? undefined
            : ofLogin !== undefined
              ? ofLogin.value
              : isMade
                ? ({ _tag: kind === "age" ? "NewAge" : kind === "ssh" ? "NewSsh" : "NewSecret" } as const)
                : valueIn(form, kind);
          const said = {
            description: text(form, "description"),
            zones: credential !== undefined ? zones.zones : home.home._tag === "Zones" ? home.home.zones : NO_ZONE,
            ...(ofLogin === undefined ? {} : { login: ofLogin.login }),
          };
          const kept =
            credential !== undefined
              ? Effect.as(
                  update.run({ ref: credential.ref, ...said, ...(value === undefined ? {} : { value }) }),
                  credential.ref,
                )
              : value !== undefined
                ? create.run({
                    store,
                    name: text(form, "name"),
                    ...said,
                    ...(store === OWN_STORE && home.home._tag === "Project" ? { projectId: home.home.projectId } : {}),
                    value,
                  })
                : Effect.undefined;
          return Effect.map(kept, (ref) => {
            setMade(showsKey && ref !== undefined ? { credential: ref, kind } : undefined);
          });
        }}
      >
        {credential === undefined && (
          <>
            <OneOf label="Kind" options={KINDS} value={kind} onChange={setKind} />
            <Field
              label="Name"
              name="name"
              required
              {...CREDENTIAL_NAME}
              placeholder={kind === "login" ? "github" : "github-token"}
            />
          </>
        )}
        {canChooseStore && (
          <OneOf
            label="Kept in"
            options={stores.map((id) => ({ id, name: id === OWN_STORE ? "Loft" : id }))}
            value={store}
            onChange={setStore}
          />
        )}
        <Field
          label="What it is for"
          hint="Agents read this too."
          name="description"
          placeholder="Reads issues of the site's repository"
          defaultValue={credential?.description}
        />
        {!isConnection && (
          <>
            {isMakeable && (
              <OneOf
                label={kind === "secret" ? "Value" : "Key"}
                {...(making ? { hint: kind === "secret" ? HOW.secret : HOW.pair } : {})}
                options={[
                  { id: "new", name: kind === "secret" ? "Create a random value" : "Create a new pair" },
                  { id: "own", name: credential === undefined ? "Use an existing one" : "Keep or replace" },
                ]}
                value={making ? "new" : "own"}
                onChange={(chosen) => {
                  setMaking(chosen === "new");
                }}
              />
            )}
            {kind === "login" ? login.fields : !isMade && <ValueFields kind={kind} isKept={credential !== undefined} />}
          </>
        )}
        {store === OWN_STORE &&
          (credential === undefined ? (
            home.field
          ) : project === undefined ? (
            zones.field
          ) : (
            <p className="text-sm text-muted-foreground">
              Only the project {project.name} and those inside it can use it. To change that, choose Move in its menu.
            </p>
          ))}
      </ModalForm>
    </Modal>
  );
}

interface PublicKeyProps {
  readonly credential: CredentialRef;
  readonly kind: KeyKind;
  readonly onClose: () => void;
}

export const PublicKeyDialog = (props: PublicKeyProps) => (
  <Modal className={FORM_WIDTH} onClose={props.onClose}>
    <PublicKey {...props} />
  </Modal>
);

/** The public key of a pair, to copy. */
export function PublicKeyText({ credential }: Pick<PublicKeyProps, "credential">) {
  const { data, error } = usePublicKey(credential);
  return error !== null ? (
    <Failed error={error} />
  ) : (
    data !== undefined && (
      <div className="flex items-start gap-1 rounded-lg border bg-code py-1.5 ps-3 pe-1.5">
        <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">{data}</code>
        <CopyButton text={data} label="Copy the public key" size="icon-xs" />
      </div>
    )
  );
}

function PublicKey({ credential, kind, onClose }: PublicKeyProps) {
  const key = usePublicKey(credential);
  return (
    <ModalView
      title={`Public key of ${plainRef(credential)}`}
      description={
        kind === "gpg"
          ? "Add it where signatures are checked, such as GitHub. Others can encrypt files for you with it, after gpg --import."
          : kind === "age"
            ? "Add it to the recipients in .sops.yaml, then run `sops updatekeys` for each existing file."
            : "Add it where you want to sign in with it, such as GitHub or a server's ~/.ssh/authorized_keys."
      }
      error={key.error}
      closing="Done"
      actions={
        <CopyButton
          text={key.data ?? ""}
          label="Copy"
          words="Copy"
          size="default"
          variant="default"
          disabled={key.data === undefined}
        />
      }
      onClose={onClose}
    >
      {key.data !== undefined && (
        <code className="rounded-lg border bg-code p-3 font-mono text-xs break-all whitespace-pre-wrap select-all">
          {key.data}
        </code>
      )}
    </ModalView>
  );
}
