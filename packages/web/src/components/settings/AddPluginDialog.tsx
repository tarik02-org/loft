import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { notDone } from "@loft/plugin/client/NotDone";
import * as Effect from "effect/Effect";
import { findPlugin, openPlugin, takePlugin } from "@loft/client/plugins/plugins";
import { NO_CONNECTIONS, useConnections } from "@loft/client/queries/connections";
import { useStartUpdate } from "@loft/client/queries/updates";
import type { CredentialRef } from "@loft/domain/Credential";
import { majorOf, readPluginSource, writePluginSource } from "@loft/domain/PluginBuild";
import type { FoundPlugin } from "@loft/domain/PluginBuild";
import { isTrusted, signerName } from "@loft/domain/PluginSigner";
import type { PluginSigner } from "@loft/domain/PluginSigner";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import { answerOf } from "@loft/utils/answering";
import { connectionTitle } from "@loft/plugin/kit/SignIn";
import { Markdown } from "@loft/ui/Markdown";
import { Button } from "@loft/ui/button";
import { FORM_WIDTH, Modal, ModalForm, ModalView } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { useRef, useState } from "react";

import { usePlugins } from "#/plugins/plugins.ts";

const bytesOf = (file: Blob) => Effect.promise(() => file.arrayBuffer().then((bytes) => new Uint8Array(bytes)));

/** Whether a person has to say whose key it is. */
const isNew = (signer: PluginSigner | null) => signer !== null && !isTrusted(signer);

interface SignatureProps {
  readonly signer: PluginSigner | null;
  /** Of the version whose place it takes, if that is signed. */
  readonly before?: { readonly version: string; readonly signer: PluginSigner } | undefined;
  /** What the person calls whoever has signed it. */
  readonly publisher: string;
  readonly onName: (publisher: string) => void;
}

/** What is to be known of who has signed a plugin, before any of it runs. */
function Signature({ signer, before, publisher, onName }: SignatureProps) {
  const isOfAnother =
    before !== undefined && (signer === null || !isTrusted(signer) || signerName(signer) !== signerName(before.signer));
  return (
    <>
      {signer?._tag === "Publisher" && signer.name === null && (
        <>
          <div className="grid gap-1">
            <p>
              This plugin is signed with a key you haven't trusted yet. Compare it with the one its publisher shows:
            </p>
            <code className="text-xs wrap-anywhere select-all">{signer.fingerprint}</code>
          </div>
          <Field
            label="Publisher"
            name="publisher"
            required
            maxLength={100}
            value={publisher}
            onChange={({ currentTarget }) => {
              onName(currentTarget.value);
            }}
          />
        </>
      )}
      <Note tone="warning" isFramed>
        {signer === null && "This plugin isn't signed, so Loft can't tell who made it or whether it was altered. "}
        {isOfAnother &&
          (before.signer._tag === "Loft"
            ? "It isn't from Loft. "
            : `It may not be from ${signerName(before.signer)}, who signed ${before.version}. `)}
        It can read and change everything in Loft, including your credentials.
      </Note>
    </>
  );
}

/** What is new in a version, and one word of warning if its first number is another one. */
function News({ from, version, changes, page }: { readonly from: string } & NonNullable<PluginInfo["newer"]>) {
  const [wrapped, setWrapped] = useState<string>();
  return (
    <>
      {majorOf(from) !== majorOf(version) && (
        <Note tone="warning" isFramed>
          A new major version may change or delete its data.
        </Note>
      )}
      {changes !== null && (
        <div className="max-h-80 overflow-auto border-s-2 ps-3 pe-2">
          <Markdown
            text={changes}
            wraps={{
              has: (name) => wrapped === name,
              toggle: (name) => {
                setWrapped(wrapped === name ? undefined : name);
              },
            }}
          />
        </div>
      )}
      {page !== null && (
        <p>
          <a href={page} target="_blank" rel="noreferrer" className="underline underline-offset-2">
            Release on GitHub
          </a>
        </p>
      )}
    </>
  );
}

/** Asks once more before a version takes the place of the one that is there. */
export function UpdatePlugin({
  plugin: { id, name, version = "", signer },
  newer,
  onClose,
}: {
  readonly plugin: PluginInfo;
  readonly newer: NonNullable<PluginInfo["newer"]>;
  readonly onClose: () => void;
}) {
  const [publisher, setPublisher] = useState("");
  const isNewKey = isNew(newer.signer);
  const start = useStartUpdate();
  // As from the list of updates, where such a one is updated without this: it waits for the agents that work with it.
  const isPlain = isTrusted(newer.signer) && majorOf(newer.version) === majorOf(version);
  const take = useChanging(
    () =>
      isPlain
        ? answerOf(() => start.mutateAsync({ id: updatableId(PLUGINS, id) }))
        : takePlugin(newer.build, isNewKey ? publisher.trim() : undefined),
    { onSuccess: onClose },
  );
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      <ModalView
        title={`Update “${name}” to ${newer.version}?`}
        description={`You have ${version}.`}
        error={take.error}
        closing="Cancel"
        actions={
          <Button
            variant={newer.signer === null ? "outline" : "default"}
            isBusy={take.isPending}
            disabled={isNewKey && publisher.trim() === ""}
            onClick={() => {
              take.mutate(undefined, { failed: SHOWN_HERE });
            }}
          >
            {newer.signer === null ? "Update to unsigned" : isNewKey ? "Trust and update" : "Update"}
          </Button>
        }
        onClose={onClose}
      >
        {!isTrusted(newer.signer) && (
          <Signature
            signer={newer.signer}
            before={signer ? { version, signer } : undefined}
            publisher={publisher}
            onName={setPublisher}
          />
        )}
        <News from={version} {...newer} />
      </ModalView>
    </Modal>
  );
}

/** All that is known before any of its code has run. */
function Found({
  found,
  isFromConversation,
  onClose,
}: {
  readonly found: FoundPlugin;
  readonly isFromConversation: boolean;
  readonly onClose: () => void;
}) {
  const { infos = [] } = usePlugins();
  const { hash, manifest, source, changes, page, signer } = found;
  const { id, name, description, version, needs } = manifest;
  const there = infos.find((info) => info.id === id);
  const before = there?.version;
  const from = isFromConversation ? "This thread" : writePluginSource(source);
  const [publisher, setPublisher] = useState(
    source._tag === "Repository" ? source.repository.replace(/\/.*$/, "") : "",
  );
  const isNewKey = isNew(signer);
  const take = useChanging(() => takePlugin(hash, isNewKey ? publisher.trim() : undefined), { onSuccess: onClose });
  const isUnsigned = signer === null;
  return (
    <ModalView
      title={
        there === undefined
          ? `Add “${name}”${isUnsigned ? ", which isn't signed" : ""}?`
          : `Replace ${before ?? `${there.name}, which comes with Loft,`} with ${isUnsigned ? "an unsigned " : ""}“${name}” ${version}?`
      }
      description={description}
      error={take.error}
      closing="Cancel"
      actions={
        <Button
          variant={isUnsigned ? "outline" : "default"}
          isBusy={take.isPending}
          disabled={isNewKey && publisher.trim() === ""}
          onClick={() => {
            take.mutate(undefined, { failed: SHOWN_HERE });
          }}
        >
          {isUnsigned
            ? there === undefined
              ? "Add unsigned"
              : "Replace with unsigned"
            : isNewKey
              ? before === undefined
                ? "Trust and add"
                : "Trust and update"
              : before === undefined
                ? "Add and run"
                : "Update"}
        </Button>
      }
      onClose={onClose}
    >
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 [&_dt]:text-muted-foreground">
        <dt>Version</dt>
        <dd>{version}</dd>
        {from !== null && (
          <>
            <dt>From</dt>
            <dd className="wrap-anywhere">{from}</dd>
          </>
        )}
        {signer !== null && isTrusted(signer) && (
          <>
            <dt>Signed by</dt>
            <dd>{signerName(signer)}</dd>
          </>
        )}
        {needs.length > 0 && (
          <>
            <dt>Needs</dt>
            <dd>{needs.map((one) => infos.find((info) => info.id === one)?.name ?? one).join(", ")}</dd>
          </>
        )}
      </dl>
      <Signature
        signer={signer}
        before={
          there === undefined
            ? undefined
            : before === undefined
              ? { version: there.name, signer: { _tag: "Loft" } }
              : there.signer
                ? { version: before, signer: there.signer }
                : undefined
        }
        publisher={publisher}
        onName={setPublisher}
      />
      {before !== undefined && (
        <News from={before} build={hash} version={version} changes={changes} page={page} signer={signer} />
      )}
    </ModalView>
  );
}

/** Gets a plugin that did not come with Loft: by its address, or as a file. */
export function AddPluginDialog({
  found: atFirst,
  onClose,
}: {
  /** One of a conversation, that was looked at already. */
  readonly found?: FoundPlugin;
  readonly onClose: () => void;
}) {
  const [found, setFound] = useState(atFirst);
  const [asksAccount, setAsksAccount] = useState(false);
  const [account, setAccount] = useState<CredentialRef>();
  const { connections } = useConnections().data ?? NO_CONNECTIONS;
  const accounts = connections.filter(({ service }) => service === "github");
  const picker = useRef<HTMLInputElement>(null);
  const open = useChanging((file: File) => Effect.flatMap(bytesOf(file), openPlugin), { onSuccess: setFound });
  const find = (form: FormData) => {
    const source = readPluginSource(text(form, "place"));
    if (source === undefined) {
      return notDone("Enter an address or a repository, such as mira/loft-tides");
    }
    const there = findPlugin(source._tag === "Repository" ? { ...source, credential: account ?? null } : source);
    return Effect.flatMap(there, (one) => {
      if (one !== undefined) {
        setFound(one);
        return Effect.void;
      }
      setAsksAccount(true);
      return notDone(
        account === undefined
          ? "This repository doesn't exist, or you need an account to see it."
          : "This account can't see such a repository.",
      );
    });
  };
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {found === undefined ? (
        <ModalForm
          title="Add plugin"
          action="Next"
          refusal={
            <Button
              variant="ghost-muted"
              disabled={open.isPending}
              onClick={() => {
                picker.current?.click();
              }}
            >
              Choose a file…
            </Button>
          }
          onSubmit={find}
          onSaved={() => undefined}
          onCancel={onClose}
        >
          <Field name="place" label="Address or GitHub repository" placeholder="mira/loft-tides" required autoFocus />
          {asksAccount &&
            (accounts.length === 0 ? (
              <Note tone="quiet">For private repositories, add a GitHub account in Connections.</Note>
            ) : (
              <OneOf
                label="Account"
                options={accounts.map((one) => ({ id: one.ref, name: connectionTitle(one) }))}
                value={account}
                onChange={setAccount}
              />
            ))}
          {open.error !== null && (
            <Note tone="bad" role="alert">
              {open.error.message}
            </Note>
          )}
          <input
            ref={picker}
            type="file"
            accept=".loft"
            hidden
            aria-label="Plugin file"
            onChange={({ currentTarget }) => {
              const [file] = currentTarget.files ?? [];
              currentTarget.value = "";
              if (file !== undefined) {
                open.mutate(file, { failed: SHOWN_HERE });
              }
            }}
          />
        </ModalForm>
      ) : (
        <Found found={found} isFromConversation={atFirst !== undefined} onClose={onClose} />
      )}
    </Modal>
  );
}
