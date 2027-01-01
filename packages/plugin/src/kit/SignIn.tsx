import type { Connect, Connection, NewOAuthApp, OAuthAppId, Service, StartSignIn } from "@loft/domain/Connection";
import { credentialNameOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { CREDENTIAL_NAME } from "@loft/domain/Keychain";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { ThreadId } from "@loft/domain/Thread";
import type { OpenSignIn } from "@loft/domain/wayBack";
import type { Zones } from "@loft/domain/Zones";
import { readBy } from "@loft/utils/answering";
import type { Reason } from "@loft/utils/Reason";
import { Button } from "@loft/ui/button";
import { FormDialog, STAYS, useDialogPresence, useIsFormBusy } from "@loft/ui/dialogs";
import { Field, OneOf, text, typed } from "@loft/ui/fields";
import { Spinner } from "@loft/ui/spinner";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import {
  AppWindowIcon,
  ArrowLeftIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  LogInIcon,
  PlusIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

import { NotDone } from "../client/NotDone.ts";
import { useConnections, useSignedIn } from "../client/known.ts";
import { useCredentialsKit } from "../host/credentialsKit.ts";
import {
  AddressField,
  AppFields,
  OTHER,
  ServicePage,
  appIn,
  hostOf,
  needAddress,
  useOtherFields,
} from "./AppFields.tsx";
import { ENDS, useSignInBeside } from "./SignInBeside.tsx";
import { useZonesField } from "./ZonesField.tsx";
import { knownAddresses, waysToSignIn } from "./signInWays.ts";
import type { EnteredMethod, OAuthMethod, Place, SignInWay } from "./signInWays.ts";

/** Whom a connection is of, for people. Where the service does not say, there may be several with nothing but a name. */
export const connectionTitle = ({ ref, login, address }: Connection): string =>
  login === null ? credentialNameOf(ref) : `${login} on ${hostOf(address)}`;

interface SignInOptions {
  /** What to choose from. */
  readonly services: ReadonlyArray<Service>;
  /** Whether a person may describe one that is not among them. */
  readonly takesOther?: boolean;
  /** The connection to sign in to again, which keeps its name and all that uses it. */
  readonly again?: Connection | undefined;
  /** The page of the settings that a sign-in on a page comes back to: that of a plugin has its id. */
  readonly settings: SettingsPageId;
  /** The thread that it comes back to in place of that. */
  readonly threadId?: ThreadId;
  /** Those that the credential is for at first. */
  readonly zones?: Zones;
  /** Those that are signed in already and can be used here. */
  readonly accounts?: ReadonlyArray<Connection>;
  /** The only address there is to sign in at. */
  readonly address?: string;
  /** What a sign-in on a page is for, beside having the account. */
  readonly wants?: Pick<StartSignIn, "scopes" | "mcpServer">;
  /** Done before the browser leaves for the service's page. */
  readonly onLeave?: () => Effect.Effect<unknown, Reason>;
  /** What else can be done here, after the ways to sign in to the service. */
  readonly others?: ReadonlyArray<OtherRow>;
  /** Asked as one of them is pressed: whether there is more to do before it is used. */
  readonly onAccount?: (connection: Connection) => boolean;
}

interface OtherRow {
  readonly title: string;
  readonly onPress: () => void;
}
const NO_OTHERS: ReadonlyArray<OtherRow> = [];

export interface SignedIn {
  readonly credential: CredentialRef;
  readonly address: string;
  /** Whether the credential was made for it just now. Another one was in the keychain before. */
  readonly isNew: boolean;
}

const nameOf = (way: SignInWay): string => {
  switch (way._tag) {
    case "Account":
      return connectionTitle(way.connection);
    case "App":
      return way.app.name;
    case "NewApp": {
      const [place, other] = way.places;
      return place === undefined || other !== undefined || way.takesOther
        ? "New OAuth app"
        : `New OAuth app at ${place.service.name}`;
    }
    case "Entered": {
      const [place, other] = way.places;
      return place === undefined || other !== undefined ? "With a token" : place.method.name;
    }
  }
};

/** What there is to know before a press on it. */
const detailOf = (way: SignInWay): string | undefined => {
  switch (way._tag) {
    case "Account": {
      const { lacks, problem, address } = way.connection;
      if (way.isReady) {
        return way.app === undefined ? undefined : `Signed in with ${way.app.name}`;
      }
      return problem === null
        ? `Needs ${lacks.join(", ")}: ${hostOf(address)} will ask you`
        : `Sign in again at ${hostOf(address)}`;
    }
    case "App":
      return `Sign in at ${hostOf(way.app.address)}`;
    case "NewApp":
    case "Entered":
      return undefined;
  }
};

/** For a list that is not the one here. */
export const wayTitle = (way: SignInWay): { readonly title: string; readonly detail?: string } => {
  const [title, detail] = [nameOf(way), detailOf(way)];
  return detail === undefined ? { title } : { title, detail };
};

/** What is written in the form of a way; none of it is what goes to the server. */
interface Filled {
  readonly serviceId?: Service["id"];
  readonly methodId?: EnteredMethod["id"];
  readonly address?: string;
}
const NOTHING: Filled = {};

/** Where an app of a service goes that has just been described. */
const newPlaceIn = (service: Service) => {
  const [place] = waysToSignIn({ apps: [] }, { services: [service] }).flatMap((way) =>
    way._tag === "NewApp" ? way.places : [],
  );
  return place === undefined ? undefined : { place, address: service.address };
};

/** Whether the dialog is still open that something was begun in. */
export function useIsWanted(): () => boolean {
  const { open } = useDialogPresence();
  const isOpen = useRef(open);
  useEffect(() => {
    isOpen.current = open;
    return () => {
      isOpen.current = false;
    };
  }, [open]);
  return () => isOpen.current;
}

type SignInAnswer = SignedIn | typeof STAYS | undefined;

/** What a way to sign in goes by, once a person has chosen it. */
interface Through {
  /** Goes to the service's page. */
  readonly leave: (
    to: Pick<StartSignIn, "service" | "address" | "method" | "app"> & Partial<Pick<StartSignIn, "again">>,
  ) => Effect.Effect<SignInAnswer, Reason>;
  readonly createApp: (app: NewOAuthApp) => Effect.Effect<OAuthAppId, Reason>;
  readonly connect: (
    entered: Pick<Connect, "service" | "address" | "method" | "name" | "value">,
  ) => Effect.Effect<CredentialRef, Reason>;
  /** Where the new app goes, for which its service may have to be saved first. */
  readonly appPlace: Effect.Effect<
    { readonly place: Place<OAuthMethod>; readonly address: string } | undefined,
    Reason
  >;
  readonly enteredPlace: { readonly place: Place<EnteredMethod>; readonly address: string } | undefined;
}

const signedInBy = Effect.fnUntraced(function* (
  way: SignInWay,
  form: FormData,
  { leave, createApp, connect, appPlace, enteredPlace }: Through,
): Effect.fn.Return<SignInAnswer, Reason> {
  switch (way._tag) {
    case "Account": {
      const { ref, service, address, method, app } = way.connection;
      if (way.isReady) {
        return { credential: ref, address, isNew: false };
      }
      if (app === null) {
        return yield* new NotDone({
          message: "The OAuth app it was signed in with no longer exists. Sign in with another one, or add it again.",
        });
      }
      return yield* leave({ service, address, method, app, again: ref });
    }
    case "App": {
      const { id, service, address } = way.app;
      return yield* leave({ service, address, method: way.method.id, app: id });
    }
    case "NewApp": {
      const at = yield* appPlace;
      if (at === undefined) {
        return undefined;
      }
      const { place, address } = at;
      const entered = yield* readBy(() => appIn(form, { service: place.service, address }));
      const app = yield* createApp(entered);
      return yield* leave({ service: entered.service, address: entered.address, method: place.method.id, app }).pipe(
        // BOUNDARY: Sign-in callbacks return untagged Reasons; each must say the app was already saved.
        Effect.mapError(
          ({ message }) => new NotDone({ message: `The OAuth app was saved, but signing in didn't start: ${message}` }),
        ),
      );
    }
    case "Entered": {
      if (enteredPlace === undefined) {
        return undefined;
      }
      const { service, method } = enteredPlace.place;
      const name = text(form, "name");
      const address = yield* readBy(() => needAddress(enteredPlace.address));
      const credential = yield* connect({
        service: service.id,
        address,
        method: method.id,
        name: name === "" ? null : name,
        value:
          method._tag === "Token"
            ? { _tag: "Token", token: Redacted.make(text(form, "secret")) }
            : { _tag: "Login", username: text(form, "username"), password: Redacted.make(typed(form, "secret")) },
      });
      return { credential, address, isNew: true };
    }
  }
});

/**
 * All ways to sign in, for whoever shows them: `run` does one, with what was entered in its `fieldsOf` if it has any.
 * Where that is on the service's page, `onBeside` is told of one that is open beside the app, for which the answer is
 * `STAYS`. Otherwise the browser leaves for it, and `useSignedIn` tells the rest once it is back.
 */
export function useSignInWays(
  {
    services,
    again,
    settings,
    threadId,
    zones: before,
    accounts,
    address: askedAt,
    wants = {},
    onLeave,
    takesOther = false,
  }: SignInOptions,
  onBeside: (page: OpenSignIn) => void,
) {
  const onlyAt = askedAt ?? again?.address;
  const connections = useConnections();
  const { connect, createApp, saveService, startSignIn } = useCredentialsKit();
  const isWanted = useIsWanted();
  const other = useOtherFields();
  const zones = useZonesField({ of: "signIn", first: before });
  const [filled, setFilled] = useState(NOTHING);
  const ways = waysToSignIn(connections, {
    services,
    again,
    address: onlyAt,
    takesOther,
    ...(accounts === undefined ? {} : { accounts }),
  });

  /** What a form is about, with what was chosen in it so far. */
  const placeIn = <Way extends Extract<SignInWay, { readonly places: unknown }>>({ places }: Way) => {
    const all: Way["places"] = places;
    const [first] = all;
    const ofService = all.filter(({ service }) => service.id === (filled.serviceId ?? first?.service.id));
    const place = ofService.find(({ method }) => method.id === filled.methodId) ?? ofService[0] ?? first;
    if (place === undefined) {
      return undefined;
    }
    const { service, method } = place;
    const only = onlyAt ?? (method._tag === "OAuth" ? method.address : null) ?? undefined;
    return {
      place: place as Way["places"][number],
      services: [...new Map(all.map((one) => [one.service.id, one.service])).values()],
      methods: ofService.map((one) => one.method),
      isAsked: only === undefined && service.isElsewhere,
      address: only ?? filled.address ?? service.address,
    };
  };

  /** Whether the form of a new app is for a service that is described there. */
  const isOther = (way: SignInWay): boolean =>
    way._tag === "NewApp" && way.takesOther && (filled.serviceId === OTHER.id || way.places.length === 0);

  const fieldsOf = (way: SignInWay): ReactNode => {
    if (way._tag === "Account" || way._tag === "App") {
      return null;
    }
    const at = placeIn(way);
    const several: ReadonlyArray<Pick<Service, "id" | "name">> = [
      ...(at?.services ?? []),
      ...(way._tag === "NewApp" && way.takesOther && at !== undefined ? [OTHER] : []),
    ];
    const choice = several.length > 1 && (
      <OneOf
        label="Service"
        options={several}
        value={isOther(way) ? OTHER.id : at?.place.service.id}
        onChange={(serviceId) => {
          setFilled({ serviceId });
        }}
      />
    );
    if (isOther(way)) {
      return (
        <>
          {choice}
          {other.fields}
          {zones.field}
        </>
      );
    }
    if (at === undefined) {
      return null;
    }
    const { place, methods, isAsked, address } = at;
    const { service, method } = place;
    return (
      <>
        {choice}
        {method._tag !== "OAuth" && methods.length > 1 && (
          <OneOf
            label="Sign in"
            options={methods}
            value={method.id}
            onChange={(methodId) => {
              setFilled({ ...filled, methodId });
            }}
          />
        )}
        {isAsked && (
          <AddressField
            known={knownAddresses(service, connections)}
            value={address}
            onChange={(written) => {
              setFilled({ ...filled, address: written });
            }}
          />
        )}
        {method._tag === "OAuth" ? (
          <AppFields service={service} method={method} address={address} />
        ) : (
          <EnteredFields service={service} method={method} address={address} />
        )}
        {again === undefined && method._tag !== "OAuth" && (
          <Field
            label="Name"
            hint="Leave empty to use the account's name."
            name="name"
            {...CREDENTIAL_NAME}
            placeholder={`${hostOf(address)}-…`}
          />
        )}
        {again === undefined && zones.field}
      </>
    );
  };

  const wanted = { name: null, zones: zones.zones, again: again?.ref ?? null };
  const leave = (
    to: Omit<Parameters<typeof startSignIn>[0], keyof typeof wanted | "settings"> & Partial<typeof wanted>,
  ) =>
    (onLeave === undefined ? Effect.void : onLeave()).pipe(
      Effect.andThen(
        startSignIn(
          { ...wanted, ...wants, ...to, settings, ...(threadId === undefined ? {} : { threadId }) },
          isWanted,
        ),
      ),
      Effect.map((page) => {
        if (page === undefined) {
          return undefined;
        }
        onBeside(page);
        return STAYS;
      }),
    );
  const newPlace = (form: FormData) =>
    readBy(() => other.read(form)).pipe(
      Effect.flatMap((described) => saveService(described)),
      Effect.map(newPlaceIn),
    );
  const run = (way: SignInWay, form: FormData): Effect.Effect<SignInAnswer, Reason> =>
    signedInBy(way, form, {
      leave,
      createApp,
      connect: (entered) => connect({ ...wanted, ...entered }),
      appPlace: way._tag !== "NewApp" ? Effect.undefined : isOther(way) ? newPlace(form) : Effect.succeed(placeIn(way)),
      enteredPlace: way._tag === "Entered" ? placeIn(way) : undefined,
    });

  /** What the button of its form says. */
  const actionOf = (way: SignInWay): string => {
    switch (way._tag) {
      case "Account":
        return "Use account";
      case "App":
        return `Go to ${hostOf(way.app.address)}`;
      case "NewApp":
        return isOther(way) ? "Add and go to its page" : `Add and go to ${hostOf(placeIn(way)?.address ?? "")}`;
      case "Entered":
        return "Connect";
    }
  };
  return {
    ways,
    fieldsOf,
    actionOf,
    run,
    /** For whom a new sign-in is, where there are several zones. */
    zones: again === undefined ? zones.field : null,
    /** Another way begins with nothing in its form. */
    clear: () => {
      setFilled(NOTHING);
    },
  };
}

/** What a person has from the service: a token, or a name with one. */
const EnteredFields = ({
  service,
  method,
  address,
}: {
  readonly service: Service;
  readonly method: EnteredMethod;
  readonly address: string;
}) => (
  <div className="grid gap-1.5">
    {method._tag === "Login" ? (
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={method.username} name="username" required />
        <Field label="Token or password" name="secret" type="password" autoComplete="new-password" required />
      </div>
    ) : (
      <Field label="Token" name="secret" type="password" autoComplete="new-password" required />
    )}
    <p className="text-xs text-muted-foreground">
      {method.page !== null && (
        <>
          <ServicePage address={address} page={method.page}>
            Create one at {service.name}
          </ServicePage>
          .{" "}
        </>
      )}
      {method.hint}
    </p>
  </div>
);

const ICONS: Readonly<Record<SignInWay["_tag"], LucideIcon>> = {
  Account: LogInIcon,
  App: AppWindowIcon,
  NewApp: PlusIcon,
  Entered: KeyRoundIcon,
};
/** Whether a press on it leaves Loft for the service. */
const isLeaving = (way: SignInWay): boolean => way._tag === "App" || (way._tag === "Account" && !way.isReady);
const isForm = (way: SignInWay): boolean => way._tag === "NewApp" || way._tag === "Entered";

interface RowProps {
  readonly icon: LucideIcon;
  readonly title: string;
  readonly detail?: string | undefined;
  readonly isWarning?: boolean;
  /** Where a press on it leads. */
  readonly to: LucideIcon | undefined;
  /** What it was pressed for goes on. */
  readonly isBusy?: boolean;
  readonly onPress: (form: HTMLFormElement | null) => void;
}

const Row = ({ icon: Icon, title, detail, isWarning = false, isBusy = false, to: To, onPress }: RowProps) => (
  <li>
    <button
      type="button"
      className="flex w-full min-w-0 cursor-pointer items-center gap-3 px-3 py-2.5 text-start outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:pointer-events-none disabled:opacity-64"
      onClick={({ currentTarget }) => {
        onPress(currentTarget.form);
      }}
    >
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="grid min-w-0 flex-1">
        <span className="wrap-anywhere">{title}</span>
        {detail !== undefined && (
          <span className={cn("text-xs wrap-anywhere text-muted-foreground", isWarning && "text-warning-foreground")}>
            {detail}
          </span>
        )}
      </span>
      {isBusy ? (
        <Spinner size="md" tone="muted" aria-label="Working" className="shrink-0" />
      ) : (
        To !== undefined && <To aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      )}
    </button>
  </li>
);

const WayRow = ({
  way,
  isPressed,
  onPress,
}: { readonly way: SignInWay; readonly isPressed: boolean } & Pick<RowProps, "onPress">) => (
  <Row
    isBusy={useIsFormBusy() && isPressed}
    icon={ICONS[way._tag]}
    title={`${nameOf(way)}${isForm(way) ? "…" : ""}`}
    detail={detailOf(way)}
    isWarning={way._tag === "Account" && !way.isReady}
    to={isLeaving(way) ? ExternalLinkIcon : isForm(way) ? ChevronRightIcon : undefined}
    onPress={onPress}
  />
);

/**
 * Signing in to a service, for a form: `fields` go into it, `action` onto its button, and `submit` answers with the
 * credential, with nothing if the browser leaves for the service's page, or with `STAYS` while that is open beside the
 * app: the form is about that then. The fields are a list of what can be done,
 * where that is more than one thing. A press there submits the form by itself, so it needs no button then.
 */
export function useSignIn(options: SignInOptions) {
  const { again, others = NO_OTHERS } = options;
  const beside = useSignInBeside();
  const { ways, fieldsOf, actionOf, run, zones, clear } = useSignInWays(options, beside.begin);
  const [openId, setOpenId] = useState<string>();
  /** Whether other ways are shown than the one that it was signed in by. */
  const [isAll, setIsAll] = useState(false);
  const pressed = useRef<SignInWay>(undefined);
  const [pressedId, setPressedId] = useState<string>();
  const [first, second] = ways;
  const same = first?._tag === "App" && first.app.id === again?.app && !isAll ? first : undefined;
  const only = first !== undefined && second === undefined && others.length === 0 && isForm(first) ? first : undefined;
  const open = same ?? only ?? ways.find(({ id }) => id === openId);

  const back = (
    <Button
      size="xs"
      variant="ghost-muted"
      className="-ms-2 justify-self-start"
      onClick={() => {
        setOpenId(undefined);
        setIsAll(true);
        clear();
      }}
    >
      <ArrowLeftIcon />
      {same === undefined ? "All ways to sign in" : "Another way"}
    </Button>
  );
  const fields =
    first === undefined ? (
      <p className="text-muted-foreground">Loft doesn't know how to sign in there.</p>
    ) : open === undefined ? (
      <>
        <ul aria-label="Ways to sign in" className="divide-y overflow-hidden rounded-lg border">
          {ways.map((way) => (
            <WayRow
              key={way.id}
              way={way}
              isPressed={way.id === pressedId}
              onPress={(form) => {
                if (isForm(way)) {
                  setOpenId(way.id);
                } else if (way._tag !== "Account" || !way.isReady || options.onAccount?.(way.connection) !== true) {
                  pressed.current = way;
                  setPressedId(way.id);
                  form?.requestSubmit();
                }
              }}
            />
          ))}
          {others.map(({ title, onPress }) => (
            <Row key={title} icon={KeyRoundIcon} title={`${title}…`} to={ChevronRightIcon} onPress={onPress} />
          ))}
        </ul>
        {ways.some(isLeaving) && zones}
      </>
    ) : (
      <>
        {open === only ? null : back}
        {open._tag === "App" ? (
          <p className="text-muted-foreground">
            {hostOf(open.app.address)} opens, and brings you back when you are done. Loft appears there as{" "}
            <span className="text-foreground">{open.app.name}</span>.
          </p>
        ) : (
          fieldsOf(open)
        )}
      </>
    );

  const goOnBeside = (now: OpenSignIn, form: FormData): Effect.Effect<SignInAnswer, Reason> =>
    Effect.map(beside.finish(now, form), (connection) => {
      // What it was wanted for was done with it on the server.
      if (connection === null || options.wants?.mcpServer !== undefined) {
        return undefined;
      }
      return options.onAccount?.(connection) === true
        ? STAYS
        : { credential: connection.ref, address: connection.address, isNew: false };
    });
  const submit = (form: FormData): Effect.Effect<SignInAnswer, Reason> => {
    if (beside.now !== undefined) {
      return goOnBeside(beside.now, form);
    }
    const way = open ?? pressed.current;
    pressed.current = undefined;
    return way === undefined ? Effect.fail(new NotDone({ message: "Choose how to sign in" })) : run(way, form);
  };
  return {
    fields: beside.now === undefined ? fields : beside.fields,
    /** Nothing while a press in the list does it. */
    action: beside.now !== undefined ? beside.action : open === undefined ? null : actionOf(open),
    /** Whether something is entered that the service gave, and nothing can be asked of its page. */
    isEntered: beside.now === undefined && open?._tag === "Entered",
    submit,
  };
}

/** What an account is signed in for once more, beside what it has. */
interface More {
  readonly name: string;
  readonly scopes: ReadonlyArray<string>;
  /** What a person has to do first. */
  readonly hint: string;
}

interface SignInDialogProps extends SignInOptions {
  readonly more?: More | undefined;
  readonly onClose: () => void;
}

/** A dialog that is only for signing in, or signing in again. */
export function SignInDialog({ onClose, more, ...options }: SignInDialogProps) {
  const { fields, action, submit } = useSignIn(
    more === undefined ? options : { ...options, wants: { scopes: more.scopes } },
  );
  const { again } = options;
  return (
    <FormDialog
      title={
        again === undefined
          ? "Sign in to a service"
          : more === undefined
            ? `Sign in again as ${connectionTitle(again)}`
            : `Add ${more.name} to ${connectionTitle(again)}`
      }
      description={
        again === undefined
          ? "Loft keeps the token encrypted and renews it."
          : (more?.hint ?? "Everything that uses this account keeps working.")
      }
      action={action}
      onClose={onClose}
      onSubmit={submit}
    >
      {fields}
    </FormDialog>
  );
}

/** For lists of accounts: signs in again to one of them. */
export function useSignInAgain(settings: SettingsPageId) {
  const { connections, services } = useConnections();
  const [chosen, setChosen] = useState<{ readonly ref: CredentialRef; readonly more: More | undefined }>();
  const known = (ref: CredentialRef | undefined) => {
    const again = connections.find((one) => one.ref === ref);
    const service = services.find(({ id }) => id === again?.service);
    return again === undefined || service === undefined ? undefined : { again, service };
  };
  const signingIn = known(chosen?.ref);
  return {
    /** Nothing for one that somebody has entered in the keychain, or whose plugin does not say how to sign in. */
    signInAgain: (ref: CredentialRef, onBegin?: () => void, more?: More) =>
      known(ref) === undefined
        ? undefined
        : () => {
            onBegin?.();
            setChosen({ ref, more });
          },
    /** For a `DialogPresence`. */
    dialog:
      signingIn === undefined ? undefined : (
        <SignInDialog
          services={[signingIn.service]}
          again={signingIn.again}
          more={chosen?.more}
          settings={settings}
          onClose={() => {
            setChosen(undefined);
          }}
        />
      ),
  };
}

/** How the sign-in went that the browser has just come back from; nothing until it is known whose it is. */
export function useSignInEnd(): { readonly isGood: boolean; readonly says: string } | undefined {
  const signedIn = useSignedIn();
  const { connections } = useConnections();
  if (signedIn === undefined) {
    return undefined;
  }
  const { end, connection: ref } = signedIn;
  const connection = connections.find((one) => one.ref === ref);
  return ref !== undefined && connection === undefined && end === "done"
    ? undefined
    : {
        isGood: end === "done",
        says: ENDS[end](connection === undefined ? "the connection" : connectionTitle(connection)),
      };
}
