import { NEW_AGE_KEY, NEW_GPG_KEY, NEW_LOGIN, NEW_PRIVATE_KEY, NEW_TEXT } from "@loft/plugin/client/credentialEntered";
import type { NewWay } from "@loft/plugin/client/credentialEntered";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import * as Effect from "effect/Effect";
import { useRemoveCredential } from "@loft/client/queries/credentials";
import { useCredentialAsk } from "@loft/client/answering/useCredentialAsk";
import type { Service } from "@loft/domain/Connection";
import { isKey } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import type { AskedKind } from "@loft/domain/CredentialAsk";
import { sentRefOf } from "@loft/domain/MessageCredential";
import type { SentCredential } from "@loft/domain/MessageCredential";
import { onlyIn } from "@loft/domain/Zones";
import { useConnections } from "@loft/plugin/client/known";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import type { OtherWay } from "@loft/plugin/kit/CredentialField";
import { openSignIn } from "@loft/client/connection/signingIn";
import { STAYS } from "@loft/ui/dialogs";
import { useSignInWays, wayTitle } from "@loft/plugin/kit/SignIn";
import { keptIfUsed } from "@loft/plugin/kit/credentialChoice";
import type { SignInWay } from "@loft/plugin/kit/signInWays";
import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import type { Reason } from "@loft/utils/Reason";
import { useRef } from "react";

import { useKeeping } from "#/components/composer/keeping.tsx";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { RequestFrame } from "#/components/requests/RequestFrame.tsx";
import { Words } from "#/components/requests/Words.tsx";
import { serviceFor } from "@loft/client/requests/credentialFit";
import { describeSecret } from "@loft/client/requests/requests";
import type { AskOf } from "@loft/client/requests/requests";
import { useZoneOf } from "@loft/client/finding/useZoneOf";
import { useRequest } from "#/components/requests/useRequest.ts";
import type { CardProps } from "#/components/requests/useRequest.ts";

const WAYS: Readonly<Record<AskedKind, readonly [NewWay]>> = {
  secret: [NEW_TEXT],
  login: [NEW_LOGIN],
  ssh: [NEW_PRIVATE_KEY],
  age: [NEW_AGE_KEY],
  gpg: [NEW_GPG_KEY],
};
const beginning = (way: Pick<NewWay, "id"> | undefined) =>
  way === undefined ? undefined : ({ _tag: "New", way: way.id } as const);

interface CredentialCardProps extends CardProps {
  readonly ask: AskOf<"Credential">;
}

/** A secret that an agent asks for. */
export function CredentialCard(card: CredentialCardProps) {
  const connections = useConnections();
  const service = isKey(card.ask.kind) ? undefined : serviceFor(card.ask, connections);
  return service === undefined ? <Card {...card} /> : <CardWithSignIn {...card} service={service} />;
}

interface SigningIn extends Pick<ReturnType<typeof useSignInWays>, "ways" | "fieldsOf" | "actionOf" | "run"> {
  readonly service: Service;
}

function CardWithSignIn({ service, ...card }: CredentialCardProps & { readonly service: Service }) {
  const { threadId } = card.request;
  const zoneId = useZoneOf(card.request);
  const { ways, fieldsOf, actionOf, run } = useSignInWays(
    {
      services: [service],
      settings: "keychain",
      threadId,
      zones: onlyIn(zoneId),
    },
    (now) => {
      openSignIn.setState({ now });
    },
  );
  return <Card {...card} signIn={{ service, ways, fieldsOf, actionOf, run }} />;
}

function Card({ ask, signIn, ...card }: CredentialCardProps & { readonly signIn?: SigningIn }) {
  const { request } = card;
  const state = useRequest(request);
  const { run: removeCredential } = useRemoveCredential();
  const zoneId = useZoneOf(request);
  const { line, kinds, name, hasPlace, whyNot, fits, fit, isNewNever, isNever } = useCredentialAsk({
    request,
    ask,
    zoneId,
    service: signIn?.service,
  });
  const keeping = useKeeping(zoneId, line.at(-1)?.id);
  const giving = useChanging((given: Effect.Effect<unknown, Reason>) => given);
  const button = useRef<HTMLButtonElement>(null);

  const others =
    isNewNever || signIn === undefined
      ? []
      : signIn.ways.map((one): OtherWay => ({
          id: one.id,
          ...wayTitle(one),
          fields: signIn.fieldsOf(one),
          // Its page opens at once: that gives the agent nothing yet, and what comes of it is chosen here.
          ...(one._tag === "App"
            ? {
                go: () => {
                  giving.mutate(signIn.run(one, new FormData()), { failed: SHOWN_HERE });
                },
              }
            : {}),
        }));
  const ways = isNewNever ? [] : WAYS[ask.kind];
  const secret = useCredentialField({
    label: "Secret",
    kinds,
    ways,
    others,
    suggested:
      fit !== undefined
        ? { _tag: "Stored", ref: fit.ref }
        : // What does not fit may be meant all the same, but not where the agent says what it is for.
          fits.length === 0 && hasPlace
          ? beginning(others.some(({ go }) => go !== undefined) ? undefined : (others[0] ?? ways[0]))
          : undefined,
    fits: new Map(fits.map(({ ref, why }) => [ref, why])),
    whyNot,
    projectIds: line.map(({ id }) => id),
    name,
    nameLabel: "Name for the agent",
    purpose: "",
  });
  const { choice, way } = secret;

  const signingIn: SignInWay | undefined =
    choice?._tag === "New" ? signIn?.ways.find(({ id }) => id === choice.way) : undefined;
  const submit = (form: FormData): Effect.Effect<unknown, Reason> => {
    if (signingIn !== undefined && signIn !== undefined) {
      const use = (ref: CredentialRef) => state.give({ _tag: "Stored", ref }, ref);
      return Effect.flatMap(signIn.run(signingIn, form), (account): Effect.Effect<unknown, Reason> => {
        // Without one, the browser is on its way to the service's page.
        if (account === undefined || account === STAYS) {
          return Effect.void;
        }
        return account.isNew
          ? keptIfUsed(account.credential, { remove: removeCredential, use })
          : use(account.credential);
      });
    }
    const chosen = secret.read(form);
    const sent: SentCredential =
      chosen._tag === "Stored"
        ? { _tag: "Stored", ref: chosen.ref }
        : { _tag: "New", name: chosen.name, value: chosen.value, ...keeping.whose() };
    return state.give(sent, sentRefOf(sent));
  };
  const press = () => {
    const form = button.current?.form;
    if (form === null || form === undefined || !form.reportValidity()) {
      return;
    }
    giving.mutate(submit(new FormData(form)), { failed: SHOWN_HERE });
  };
  const isPending = state.isPending || giving.isPending;
  return (
    <RequestFrame
      {...card}
      state={{ ...state, isPending, problem: giving.error?.message ?? state.problem }}
      title={`The agent needs ${describeSecret(ask)}`}
      offers={[]}
      // What is asked for here may be what a stranger told the agent to. So only a press on the button gives it, and no
      // number, no Enter and no key that answers other requests.
      onNumber={() => false}
      onSend={() => undefined}
      beside={
        !isNever && (
          <Button ref={button} type="button" size="sm" isBusy={isPending} onClick={press}>
            {signingIn === undefined ? "Give access" : signIn?.actionOf(signingIn)}
          </Button>
        )
      }
    >
      <figure className="grid gap-1">
        <figcaption className="text-xs text-muted-foreground">In the agent's words</figcaption>
        <blockquote className="rounded-lg bg-muted/60 px-3 py-2">
          <Words of={request}>{ask.purpose}</Words>
        </blockquote>
      </figure>
      {isNever ? (
        <Note tone="warning">
          Your permissions don't let agents use credentials here.{" "}
          <SettingsLink section="permissions" className="text-primary underline-offset-4 hover:underline">
            Change this in Permissions
          </SettingsLink>
          , or decline.
        </Note>
      ) : (
        <>
          <div className="grid gap-1.5">
            {secret.field}
            {fit !== undefined && choice?._tag === "Stored" && choice.ref === fit.ref && (
              <p className="text-xs text-muted-foreground">{fit.why}</p>
            )}
            {choice === undefined && fits.length > 1 && (
              <p className="text-xs text-muted-foreground">Several fit, so choose one</p>
            )}
          </div>
          {way !== undefined && keeping.fields}
          <p className="text-xs text-muted-foreground">
            {card.request.programs === undefined
              ? "The agent's commands can use it in this thread without asking you."
              : "Loft asks you each time the agent uses it, until you write in the thread yourself."}
          </p>
        </>
      )}
    </RequestFrame>
  );
}
