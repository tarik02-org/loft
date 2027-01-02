import type { Connection, Service } from "@loft/domain/Connection";
import { OWN_STORE, credentialNameOf, plainNameOf } from "@loft/domain/Credential";
import type { Credential, CredentialKind, CredentialRef } from "@loft/domain/Credential";
import { CREDENTIAL_NAME } from "@loft/domain/Keychain";
import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import { NO_ZONE } from "@loft/domain/Zones";
import { Fold } from "@loft/ui/Fold";
import { readBy } from "@loft/utils/answering";
import type { Reason } from "@loft/utils/Reason";
import { Button } from "@loft/ui/button";
import { STAYS } from "@loft/ui/dialogs";
import { Field, Labeled, text, typed } from "@loft/ui/fields";
import {
  Menu,
  MenuFilter,
  MenuFilterInput,
  MenuItem,
  MenuItemLabel,
  MenuList,
  MenuPopup,
  MenuTrigger,
} from "@loft/ui/menu";
import { SELECT_LOOK } from "@loft/ui/select";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import {
  CheckIcon,
  ChevronDownIcon,
  ExternalLinkIcon,
  FileBadgeIcon,
  FileKeyIcon,
  FileLockIcon,
  KeyRoundIcon,
  LogInIcon,
  PlusIcon,
  UserRoundIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRef, useState } from "react";
import type { ReactNode } from "react";

import { NotDone } from "../client/NotDone.ts";
import { useConnections } from "../client/known.ts";
import { useCredentialsKit } from "../host/credentialsKit.ts";
import { ValueFields } from "./CredentialValue.tsx";
import { connectionTitle, useSignIn } from "./SignIn.tsx";
import type { SignedIn } from "./SignIn.tsx";
import { enteredAs } from "../client/credentialEntered.ts";
import type { Entered, NewWay } from "../client/credentialEntered.ts";
import { keptIfUsed, lasting, madeFor, newCredentialName, offeredOf, otherKind } from "./credentialChoice.ts";

export const CREDENTIAL_ICONS: Readonly<Record<CredentialKind, LucideIcon>> = {
  secret: KeyRoundIcon,
  login: UserRoundIcon,
  ssh: FileKeyIcon,
  age: FileLockIcon,
  gpg: FileBadgeIcon,
  oauth: LogInIcon,
};

export type CredentialChoice =
  | { readonly _tag: "None" }
  | { readonly _tag: "Stored"; readonly ref: CredentialRef }
  /** One that is entered here, in one of the ways there are. */
  | { readonly _tag: "New"; readonly way: string };

interface PickerProps {
  /** A word or two for what it is here: `Access key`. */
  readonly label: string;
  /** Where something else on its line says already what it is for. */
  readonly isLabelHidden?: boolean;
  readonly hint?: ReactNode;
  /** Without one, nothing is chosen yet. */
  readonly choice: CredentialChoice | undefined;
  /** What it means that there is none. Without it, one is needed. */
  readonly none?: string;
  /** What can be entered here, in words such as `New access key`. */
  readonly ways: ReadonlyArray<Pick<OtherWay, "id" | "title" | "detail" | "go">>;
  readonly whyNot: (credential: Credential) => string | undefined;
  readonly fits?: ReadonlyMap<CredentialRef, string>;
  /** Those whose own credentials can be chosen too: what they are chosen for is for agents of these alone. */
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  readonly onChange: (choice: CredentialChoice) => void;
  /** The fields for one that is entered here. */
  readonly children?: ReactNode;
}

/** What credentials are called for people: a sign-in by whom it is of. */
export function useCredentialTitles() {
  const { connections } = useConnections();
  return (ref: CredentialRef) => {
    const connection = connections.find((one) => one.ref === ref);
    return connection === undefined ? plainNameOf(ref) : connectionTitle(connection);
  };
}

const NONE_FIT: ReadonlyMap<CredentialRef, string> = new Map();

/** How many are shown that do not fit. Who looks for another one writes more of its name. */
const OTHERS = 3;

/** Chooses one of the credentials there are, or to enter a new one, whose fields are below it then. */
export function CredentialPicker({
  label,
  isLabelHidden = false,
  hint,
  choice,
  none,
  ways,
  whyNot,
  fits = NONE_FIT,
  projectIds,
  onChange,
  children,
}: PickerProps) {
  const { credentials: all, CredentialUse } = useCredentialsKit();
  const credentials = lasting(all, projectIds);
  const titleOf = useCredentialTitles();
  const [isOpen, setIsOpen] = useState(false);
  const [words, setWords] = useState("");
  const fields = useRef<HTMLDivElement>(null);
  const entersNow = useRef(false);
  const popup = useRef<HTMLDivElement>(null);
  /** Where it came up. It stays there while a search makes it longer, or the field would jump away from who types. */
  const [side, setSide] = useState<"top" | "bottom">();
  const isNew = choice?._tag === "New";
  const offered = offeredOf(credentials, { words, titleOf: ({ ref }) => titleOf(ref), whyNot });
  const fitting = offered
    .filter(({ why }) => why === undefined)
    .toSorted((one, other) => Number(fits.has(other.credential.ref)) - Number(fits.has(one.credential.ref)));
  const others = offered.filter(({ why }) => why !== undefined).slice(0, OTHERS);
  const choose = (next: CredentialChoice) => {
    entersNow.current = next._tag === "New";
    onChange(next);
  };

  const stored = choice?._tag === "Stored" ? choice.ref : undefined;
  const Icon = isNew ? PlusIcon : CREDENTIAL_ICONS[credentials.find(({ ref }) => ref === stored)?.kind ?? "secret"];
  const shown =
    choice === undefined
      ? undefined
      : choice._tag === "None"
        ? none
        : choice._tag === "Stored"
          ? titleOf(choice.ref)
          : ways.find(({ id }) => id === choice.way)?.title;
  return (
    <div className="grid">
      <Labeled label={label} isLabelHidden={isLabelHidden} hint={hint}>
        <MenuFilter filter={null} autoHighlight="always" value={words} onValueChange={setWords}>
          <Menu
            open={isOpen}
            onOpenChange={(open) => {
              setIsOpen(open);
              if (open) {
                setWords("");
                setSide(undefined);
                entersNow.current = false;
              }
            }}
            onOpenChangeComplete={(open) => {
              if (open) {
                setSide(popup.current?.dataset["side"] === "top" ? "top" : "bottom");
              }
            }}
          >
            <MenuTrigger aria-label={`${label}: ${shown ?? "none"}`} className={cn("flex", SELECT_LOOK)}>
              {(isNew || stored !== undefined) && <Icon className="size-4 shrink-0 text-muted-foreground" />}
              <span
                className={cn("min-w-0 flex-1 truncate", stored === undefined && !isNew && "text-muted-foreground")}
              >
                {shown ?? "Choose…"}
              </span>
              <ChevronDownIcon className="-me-1 size-3.5 shrink-0 opacity-70" />
            </MenuTrigger>
            <MenuPopup
              ref={popup}
              align="start"
              {...(side === undefined ? {} : { side, collisionAvoidance: { side: "none" } })}
              className="w-(--anchor-width) min-w-[min(18rem,calc(100vw-2rem))]"
              // Who wants to enter one goes on with that.
              finalFocus={() =>
                entersNow.current ? (fields.current?.querySelector<HTMLElement>("input, textarea") ?? true) : true
              }
            >
              <MenuFilterInput aria-label={`Search: ${label}`} placeholder="Search the keychain" />
              <MenuList aria-label={label}>
                <div
                  role="presentation"
                  className="max-h-[min(16rem,calc(var(--available-height)-8rem))] overflow-y-auto"
                >
                  {none !== undefined && words === "" && (
                    <Row
                      title={none}
                      isChosen={choice?._tag === "None"}
                      onChoose={() => {
                        choose({ _tag: "None" });
                      }}
                    />
                  )}
                  {fitting.map(({ credential: { ref, kind }, title }) => (
                    <Row
                      key={ref}
                      icon={CREDENTIAL_ICONS[kind]}
                      title={title}
                      detail={fits.get(ref) ?? <CredentialUse credential={ref} />}
                      isChosen={ref === stored}
                      onChoose={() => {
                        choose({ _tag: "Stored", ref });
                      }}
                    />
                  ))}
                  {offered.length === 0 && words !== "" && (
                    <p role="presentation" className="px-2 py-3 text-center text-sm text-muted-foreground">
                      No results
                    </p>
                  )}
                </div>
                {ways.length > 0 && (
                  <div
                    role="presentation"
                    className={cn(
                      (fitting.length > 0 || (words === "" ? none !== undefined : others.length === 0)) &&
                        "mt-1 border-t pt-1",
                    )}
                  >
                    {ways.map(({ id, title, detail, go }) => (
                      <Row
                        key={id}
                        icon={go === undefined ? PlusIcon : ExternalLinkIcon}
                        title={go === undefined ? `${title}…` : title}
                        {...(detail === undefined ? {} : { detail })}
                        isChosen={isNew && choice.way === id}
                        onChoose={
                          go ??
                          (() => {
                            choose({ _tag: "New", way: id });
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                {/* After what can be chosen, so that Enter always does something. */}
                {others.length > 0 && (
                  <div role="presentation" className="mt-1 border-t pt-1">
                    {others.map(({ credential: { ref, kind }, title, why }) => (
                      <Row key={ref} icon={CREDENTIAL_ICONS[kind]} title={title} detail={why} isOther />
                    ))}
                  </div>
                )}
              </MenuList>
            </MenuPopup>
          </Menu>
        </MenuFilter>
      </Labeled>
      <Fold open={isNew && children !== undefined}>
        <div ref={fields} role="group" aria-label={shown} className="mt-2 grid gap-4 rounded-lg border p-3">
          {children}
        </div>
      </Fold>
    </div>
  );
}

interface RowProps {
  readonly icon?: LucideIcon;
  readonly title: string;
  readonly detail?: ReactNode;
  readonly isChosen?: boolean;
  /** One that does not fit, and says why. */
  readonly isOther?: boolean;
  readonly onChoose?: () => void;
}

const Row = ({ icon: Icon, title, detail, isChosen = false, isOther = false, onChoose }: RowProps) => (
  <MenuItem aria-current={isChosen ? "true" : undefined} disabled={isOther} onClick={onChoose}>
    {Icon === undefined ? <span className="-mx-0.5 w-4.5 shrink-0 sm:w-4" /> : <Icon />}
    <span className="grid min-w-0 flex-1">
      <MenuItemLabel>{title}</MenuItemLabel>
      {detail !== undefined && <span className="truncate text-xs text-muted-foreground">{detail}</span>}
    </span>
    {isChosen && <CheckIcon />}
  </MenuItem>
);

interface SignInFieldOptions {
  readonly service: Service;
  /** The page of the settings that a sign-in on a page comes back to: that of a plugin has its id. */
  readonly settings: SettingsPageId;
  /** Why a sign-in to the service cannot be used here. */
  readonly whyNot: (connection: Connection) => string | undefined;
  readonly before?: CredentialRef | undefined;
  /** Whether there is more to say of this one before it can be used, such as which of its sites. */
  readonly asksMore?: (connection: Connection) => boolean;
  /** What a sign-in on a page is to ask for beside what is usual. */
  readonly wants?: { readonly scopes: ReadonlyArray<string> } | undefined;
  /** What the button of the form says once it is known who it is. */
  readonly action: string;
}

const NEVER = () => false;

/**
 * Whom to be at a service: one that is signed in to already, which is used with a press, or another one, who signs in.
 * `save` is told of who that is, and a sign-in that was made for it is gone again if it fails. What it answers is for the
 * form: that stays open while the service's page is beside the app.
 */
export function useSignInField({
  service,
  settings,
  whyNot,
  before,
  asksMore = NEVER,
  wants,
  action,
}: SignInFieldOptions) {
  const { connections } = useConnections();
  const { removeCredential } = useCredentialsKit();
  const accounts = connections.filter((one) => one.service === service.id && whyNot(one) === undefined);
  const [chosen, setChosen] = useState(before);
  const signIn = useSignIn({
    services: [service],
    settings,
    accounts,
    ...(wants === undefined ? {} : { wants: { scopes: wants.scopes } }),
    onAccount: (connection) => {
      const isMore = asksMore(connection);
      if (isMore) {
        setChosen(connection.ref);
      }
      return isMore;
    },
  });
  const known = accounts.find(({ ref }) => ref === chosen);
  const save = <A,>(
    form: FormData,
    use: (signedIn: SignedIn) => Effect.Effect<A, Reason>,
  ): Effect.Effect<A | typeof STAYS | undefined, Reason> =>
    known !== undefined
      ? use({ address: known.address, credential: known.ref, isNew: false })
      : Effect.flatMap(signIn.submit(form), (signedIn): Effect.Effect<A | typeof STAYS | undefined, Reason> =>
          signedIn === undefined || signedIn === STAYS
            ? Effect.succeed(signedIn)
            : signedIn.isNew
              ? keptIfUsed(signedIn.credential, { remove: removeCredential, use: () => use(signedIn) })
              : use(signedIn),
        );
  return {
    /** The one that is chosen, unless one signs in or is used at once. */
    known,
    /** For the button of the form: none while a press in the field does it. */
    action: known === undefined ? signIn.action : action,
    isEntered: signIn.isEntered,
    save,
    field:
      known === undefined ? (
        signIn.fields
      ) : (
        <div className="flex min-w-0 items-center gap-3 rounded-lg border px-3 py-2">
          <LogInIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 wrap-anywhere">{connectionTitle(known)}</span>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setChosen(undefined);
            }}
          >
            Another account
          </Button>
        </div>
      ),
  };
}

/** Another way to have one, which who asks for it does by itself. */
export interface OtherWay {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  /** What is entered for it. */
  readonly fields: ReactNode;
  /** In place of that: it is done at once. */
  readonly go?: () => void;
  /** Never where the field begins: it has to be meant. */
  readonly isAside?: boolean;
}
const NO_OTHERS: ReadonlyArray<OtherWay> = [];

interface CredentialOptions {
  readonly label: string;
  readonly hint?: ReactNode;
  readonly none?: string;
  /** The one there is. */
  readonly before?: CredentialRef | undefined;
  readonly kinds: ReadonlyArray<CredentialKind>;
  /** The first one is where it begins if none of the keychain can be used. */
  readonly ways: ReadonlyArray<NewWay>;
  /** Before the others. While one of these is chosen, `way` is none, and `read` is not to be asked. */
  readonly others?: ReadonlyArray<OtherWay>;
  /** What is chosen until a person chooses. */
  readonly suggested?: CredentialChoice | undefined;
  /** By what some fit better than others. They are first in the list, and say so. */
  readonly fits?: ReadonlyMap<CredentialRef, string>;
  /** What a new one is called unless a person says otherwise: after what it is for. */
  readonly name: string;
  /** What the field for that is called, where it may be for more than the keychain. */
  readonly nameLabel?: string;
  /** What a new one is for, as the keychain says it. */
  readonly purpose: string;
  /** Why one of these kinds cannot be used all the same. */
  readonly whyNot?: (credential: Credential) => string | undefined;
  /** As for `CredentialPicker`. */
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
  /** Names that others are to have, which are not made yet. */
  readonly taken?: ReadonlyArray<string>;
  /** Begins with a new one of the first way, that has this value. */
  readonly entered?: string | undefined;
  /** Of several in one form, a word of each, so that their fields are not taken for each other. */
  readonly among?: string;
}

const nothingChosen = (label: string) => `${label}: choose one, or enter a new one`;

/** Those of the fields here begin with it, as the form may have a `name` of its own. */
const PREFIX = "credential.";

/**
 * A credential that a form asks for: `field` goes into it, and `save` answers with what `use` does with the one that is
 * chosen. One that was entered is made only then, and is gone again if `use` fails. It is in no zone, as only the server
 * uses it, so no agent can ask for it.
 */
export function useCredentialField(options: CredentialOptions) {
  const { label, hint, none, before, kinds, ways, others = NO_OTHERS, suggested, name, purpose, entered } = options;
  const prefix = options.among === undefined ? PREFIX : `${PREFIX}${options.among}.`;
  const [firstWay] = ways;
  // One that is done at once waits for a press.
  const begins = others.some(({ go }) => go !== undefined)
    ? undefined
    : (others.find(({ isAside = false }) => !isAside) ?? firstWay);
  const connections = useConnections();
  const { credentials, createCredential, removeCredential } = useCredentialsKit();
  const isOther = otherKind(kinds, connections);
  const whyNot = (credential: Credential) => isOther(credential) ?? options.whyNot?.(credential);
  const [chosen, setChoice] = useState<CredentialChoice | undefined>(() =>
    before !== undefined
      ? { _tag: "Stored", ref: before }
      : none !== undefined
        ? { _tag: "None" }
        : entered === undefined && lasting(credentials, options.projectIds).some((one) => whyNot(one) === undefined)
          ? undefined
          : begins === undefined
            ? undefined
            : { _tag: "New", way: begins.id },
  );
  const choice = chosen ?? suggested;
  const [written, setWritten] = useState<string>();
  /** The one that is being made, whose name is not taken by another one. */
  const [making, setMaking] = useState<string>();
  const taken = new Set([
    ...credentials.map(({ ref }) => credentialNameOf(ref)).filter((one) => one !== making),
    ...(options.taken ?? []),
  ]);
  const proposed = newCredentialName(name, taken);
  const other = choice?._tag === "New" ? others.find(({ id }) => id === choice.way) : undefined;
  const way =
    choice?._tag === "New" && other === undefined ? (ways.find(({ id }) => id === choice.way) ?? firstWay) : undefined;

  const enter = (form: FormData, wanted: NewWay) =>
    enteredAs(wanted, {
      label,
      typed: (part) => typed(form, `${prefix}${part}`),
      name: text(form, `${prefix}name`) || proposed,
      taken,
    });
  const make = Effect.fn("make")((form: FormData, wanted: NewWay) =>
    Effect.flatMap(
      readBy(() => enter(form, wanted)),
      ({ name: called, value }) => {
        setMaking(called);
        return createCredential({ store: OWN_STORE, name: called, description: purpose, zones: NO_ZONE, value });
      },
    ),
  );
  /** The same as `save` has, for who makes it another way. */
  const read = (form: FormData): Entered => {
    const stored = choice?._tag === "Stored" ? credentials.find(({ ref }) => ref === choice.ref) : undefined;
    if (stored !== undefined) {
      return { _tag: "Stored", ref: stored.ref, kind: stored.kind };
    }
    if (way === undefined) {
      throw new Error(nothingChosen(label));
    }
    return enter(form, way);
  };

  const save = <A,>(
    form: FormData,
    use: (ref: CredentialRef, isNew: boolean) => Effect.Effect<A, Reason>,
    /** For where none is chosen. */
    without?: () => Effect.Effect<A, Reason>,
  ): Effect.Effect<A, Reason> => {
    if (choice?._tag === "Stored") {
      return use(choice.ref, false);
    }
    if (choice?._tag === "None" && without !== undefined) {
      return without();
    }
    if (way === undefined) {
      return Effect.fail(new NotDone({ message: nothingChosen(label) }));
    }
    return madeFor({ make: make(form, way), remove: removeCredential, use: (ref) => use(ref, true) }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          setMaking(undefined);
        }),
      ),
    );
  };

  const field = (
    <CredentialPicker
      label={label}
      hint={hint}
      choice={choice}
      {...(none === undefined ? {} : { none })}
      ways={[...others, ...ways]}
      whyNot={whyNot}
      {...(options.fits === undefined ? {} : { fits: options.fits })}
      projectIds={options.projectIds}
      onChange={setChoice}
    >
      {other?.fields}
      {way !== undefined && (
        <>
          {way.isPair !== true && (
            <ValueFields
              key={way.id}
              {...(entered === undefined || way.id !== firstWay?.id ? {} : { entered })}
              kind={way.kind}
              prefix={prefix}
              {...(way.words === undefined ? {} : { words: way.words })}
            />
          )}
          <Field
            label={options.nameLabel ?? "Name in the keychain"}
            name={`${prefix}name`}
            required
            {...CREDENTIAL_NAME}
            value={written ?? proposed}
            onChange={({ target }) => {
              setWritten(target.value);
            }}
          />
        </>
      )}
    </CredentialPicker>
  );
  return { field, choice, way, read, save };
}
