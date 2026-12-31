import { readBy } from "@loft/utils/answering";
import { plainRef } from "@loft/domain/Credential";
import type { MessageCredential } from "@loft/domain/MessageCredential";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import { CREDENTIAL_ICONS, useCredentialField, useCredentialTitles } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { ComposerControl, ControlRowsContext } from "@loft/ui/ComposerControl";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { MenuButton } from "@loft/ui/ContextMenu";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@loft/ui/menu";
import { Tip } from "@loft/ui/Tip";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { cn } from "@loft/ui/utils";
import {
  BookmarkIcon,
  BookmarkPlusIcon,
  FileIcon,
  KeyRoundIcon,
  PlusIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { ReactNode, RefObject } from "react";

import { useCredentials, useZones } from "@loft/client/queries/lists";
import { useGivenSecrets, useTakeSecretBack } from "@loft/client/queries/credentials";
import { useKeeping } from "#/components/composer/keeping.tsx";
import { useProjectMeant } from "@loft/client/finding/projectMeant";
import type { useStash } from "@loft/client/drafts/useStash";
import { offerBesideText } from "#/components/frame/besideText.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { MenuSheet } from "#/components/phone/MenuSheet.tsx";
import type { DraftSecret } from "@loft/client/message/drafts";
import { asDraftSecret, FOR_MESSAGE, namesOfNew, whyNotWith } from "@loft/client/message/giving";
import { isHeld, shownSecret } from "@loft/client/message/messageSecrets";

// Secrets that go with a message: how they are chosen, and how they are shown above it. Nowhere is a value.

interface SecretDialogProps {
  /** That of the conversation, as far as it is in one. */
  readonly zoneId: ZoneId;
  /** The project that the conversation is in, or is begun in. */
  readonly projectId: ProjectId | null | undefined;
  /** Those that the message has already. */
  readonly secrets: ReadonlyArray<DraftSecret>;
  /** What was found in the text. */
  readonly pasted?: string | undefined;
  readonly onGive: (secret: DraftSecret) => void;
  readonly onClose: () => void;
}

function SecretDialog({ zoneId, projectId, secrets, pasted, onGive, onClose }: SecretDialogProps) {
  const zone = useZones().find(({ id }) => id === zoneId);
  const keeping = useKeeping(zoneId, projectId);
  const { line } = useProjectMeant(projectId);
  const secret = useCredentialField({
    ...FOR_MESSAGE,
    whyNot: whyNotWith(secrets, zone, line),
    projectIds: line.map(({ id }) => id),
    taken: namesOfNew(secrets),
    entered: pasted,
    purpose: "",
  });
  const isNew = secret.way !== undefined;
  return (
    <FormDialog
      title="Add a credential"
      description="The agent's commands can use it in this thread without asking you."
      action="Add"
      onClose={onClose}
      onSubmit={(form) =>
        readBy(() => {
          onGive(asDraftSecret(secret.read(form), keeping.whose()));
        })
      }
    >
      {secret.field}
      {isNew && keeping.fields}
    </FormDialog>
  );
}

interface AttachMenuProps extends Omit<SecretDialogProps, "onClose" | "pasted"> {
  /** What the message field is in, whose menu has the same. */
  readonly around: RefObject<HTMLElement | null>;
  readonly onFiles: () => void;
  /** Without it, the message is none that could be put away. */
  readonly stash: ReturnType<typeof useStash> | undefined;
  /** What the thread works with, where that has no room beside it, as on a phone. */
  readonly controls?: ReactNode;
}

/** What can go with a message beside its text. */
export function AttachMenu({ around, onFiles, stash, controls, ...props }: AttachMenuProps) {
  const [isGiving, setIsGiving] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const isPhone = useIsPhone();
  const entries: ReadonlyArray<MenuEntry> = [
    { label: "Files…", icon: FileIcon, onSelect: onFiles },
    {
      label: "Credential…",
      icon: KeyRoundIcon,
      onSelect: () => {
        setIsGiving(true);
      },
    },
    ...(stash === undefined
      ? []
      : [
          "separator" as const,
          { label: "Move to stash", icon: BookmarkPlusIcon, disabled: !stash.canPut, onSelect: stash.put },
          {
            label: "Stash…",
            icon: BookmarkIcon,
            disabled: stash.entries.length === 0,
            ...(isPhone && stash.entries.length > 0 ? { detail: String(stash.entries.length) } : {}),
            onSelect: () => {
              stash.setIsOpen(true);
            },
          },
        ]),
  ];
  const entriesNow = useEffectEvent(() => entries);
  useEffect(
    () => (around.current === null ? undefined : offerBesideText(around.current, () => entriesNow())),
    [around],
  );
  const look = { "aria-label": "Attach", title: "Attach files or a credential", className: "w-7 px-0" };
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      {isPhone ? (
        <>
          <ComposerControl
            {...look}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            onClick={() => {
              setIsOpen(true);
            }}
          >
            <PlusIcon />
          </ComposerControl>
          <MenuSheet open={isOpen} title="Attach" entries={entries} onClose={close}>
            {controls !== undefined && (
              <ControlRowsContext value={close}>
                <hr className="mx-3 my-1.5 border-edge" />
                <div className="grid grid-cols-1">{controls}</div>
              </ControlRowsContext>
            )}
          </MenuSheet>
        </>
      ) : (
        <MenuButton entries={entries} align="start" side="top" render={<ComposerControl {...look} />}>
          <PlusIcon />
        </MenuButton>
      )}
      <DialogPresence>
        {isGiving ? (
          <SecretDialog
            {...props}
            onClose={() => {
              setIsGiving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

interface PastedSecretProps extends Omit<SecretDialogProps, "onClose" | "pasted"> {
  /** What it looks like, in words. */
  readonly what: string;
  readonly value: string;
}

/** Offers to take a secret out of the text. */
export function PastedSecret({ what, value, ...props }: PastedSecretProps) {
  const [isGiving, setIsGiving] = useState(false);
  return (
    <div role="status" className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <KeyRoundIcon aria-hidden className="size-3.5 shrink-0 text-warning-foreground" />
      This looks like {what}, and would stay visible in the thread.
      <Button
        size="xs"
        variant="outline"
        onClick={() => {
          setIsGiving(true);
        }}
      >
        Send as a credential
      </Button>
      <DialogPresence>
        {isGiving ? (
          <SecretDialog
            {...props}
            pasted={value}
            onClose={() => {
              setIsGiving(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </div>
  );
}

const CHIP =
  "flex h-8 max-w-64 min-w-0 items-center gap-2 rounded-lg border bg-background px-2.5 text-xs text-foreground";

/** One that goes with a message that is being written. */
export function SecretTile({ secret, onRemove }: { readonly secret: DraftSecret; readonly onRemove: () => void }) {
  const titleOf = useCredentialTitles();
  const { ref, kind } = shownSecret(secret);
  const Icon = CREDENTIAL_ICONS[kind];
  const name = titleOf(ref);
  const isMissing = !isHeld(secret);
  return (
    <Tip says={isMissing ? "Drafts don't keep the value of a credential. Remove it and add it again." : undefined}>
      <li className={cn(CHIP, "pe-1", isMissing ? "border-destructive" : "border-border/80")}>
        <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <span className="min-w-0 truncate">{name}</span>
        {isMissing && <span className="shrink-0 text-error-foreground">Enter it again</span>}
        <Button size="icon-tiny" variant="ghost-muted" aria-label={`Remove ${name}`} onClick={onRemove}>
          <XIcon />
        </Button>
      </li>
    </Tip>
  );
}

interface GivenSecretProps {
  /** None before the agent has the message. */
  readonly threadId: ThreadId | undefined;
  readonly credential: MessageCredential;
}

/** One that was sent with a message, and how it is taken back. */
function GivenSecret({ threadId, credential: { ref: sent, kind } }: GivenSecretProps) {
  const credentials = useCredentials();
  const titleOf = useCredentialTitles();
  const openSettings = useOpenSettings();
  const takeBack = useTakeSecretBack();
  const here = useGivenSecrets().data?.filter((one) => one.threadId === threadId);
  // Since then it may have been moved to a project, or from one.
  const ref =
    [sent, ...(here ?? []).map((one) => one.ref)].find(
      (one) => plainRef(one) === plainRef(sent) && credentials.some((other) => other.ref === one),
    ) ?? sent;
  const isHere = here?.some((one) => one.ref === ref);
  const known = credentials.find((one) => one.ref === ref);
  const Icon = CREDENTIAL_ICONS[kind];
  const isOver = threadId !== undefined && isHere === false;
  return (
    <li>
      <Menu>
        <MenuTrigger
          disabled={threadId === undefined || known === undefined}
          className={cn(
            CHIP,
            "cursor-pointer border-border/80 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-disabled:cursor-default data-disabled:hover:bg-background",
          )}
        >
          <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
          <span className="sr-only">Secret</span>
          <span className={cn("min-w-0 truncate", isOver && "text-muted-foreground")}>{titleOf(ref)}</span>
          {isOver && (
            <span className="shrink-0 text-muted-foreground">{known === undefined ? "Deleted" : "Taken back"}</span>
          )}
        </MenuTrigger>
        <MenuPopup align="end">
          {threadId !== undefined && isHere === true && (
            <MenuItem
              variant={known?.isOfThread === true ? "destructive" : "default"}
              onClick={() => {
                takeBack.mutate({ threadId, ref }, { failed: "Couldn't revoke the credential" });
              }}
            >
              {known?.isOfThread === true ? <Trash2Icon /> : <Undo2Icon />}
              {known?.isOfThread === true ? "Delete" : "Revoke"}
            </MenuItem>
          )}
          <MenuItem
            onClick={() => {
              openSettings("keychain", ref);
            }}
          >
            <KeyRoundIcon />
            Open in the keychain
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}

export const GivenSecrets = ({
  threadId,
  credentials,
  className,
}: Pick<GivenSecretProps, "threadId"> & {
  readonly credentials: ReadonlyArray<MessageCredential>;
  readonly className?: string;
}) =>
  credentials.length > 0 && (
    <ul aria-label="Secrets" className={cn("flex max-w-[80%] flex-wrap justify-end gap-2", className)}>
      {credentials.map((credential) => (
        <GivenSecret key={credential.ref} threadId={threadId} credential={credential} />
      ))}
    </ul>
  );
