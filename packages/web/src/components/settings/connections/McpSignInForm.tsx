import { NEW_LOGIN, NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { startSignIn } from "@loft/client/queries/connections";
import { useRemoveCredential } from "@loft/client/queries/credentials";
import { signInToMcpServer, tryMcpServer } from "@loft/client/queries/mcpServers";
import type { Connection, Service } from "@loft/domain/Connection";
import type { CredentialRef } from "@loft/domain/Credential";
import { McpClientNeeded } from "@loft/domain/McpServer";
import type { McpClient, McpServer, McpSignInChoice } from "@loft/domain/McpServer";
import type { McpTrial } from "@loft/domain/McpTrial";
import { showHidden } from "@loft/domain/hiddenText";
import { useConnections } from "@loft/plugin/client/known";
import { hostOf } from "@loft/plugin/kit/AppFields";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import type { OtherWay } from "@loft/plugin/kit/CredentialField";
import { useIsWanted, useSignIn } from "@loft/plugin/kit/SignIn";
import { keptIfUsed } from "@loft/plugin/kit/credentialChoice";
import { waysToSignIn } from "@loft/plugin/kit/signInWays";
import type { OpenSignIn } from "@loft/domain/wayBack";
import { notDone } from "@loft/plugin/client/NotDone";
import { useSignInBeside } from "@loft/plugin/kit/SignInBeside";
import { ModalForm, STAYS } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useState } from "react";
import type { ReactNode } from "react";

const isClientNeeded = Schema.is(McpClientNeeded);

const WAYS = {
  None: "None",
  OAuth: "On its page",
  Credential: "With a credential",
} as const satisfies Record<McpSignInChoice["_tag"], string>;
export type Way = McpSignInChoice["_tag"];

interface SignInFieldsProps<Offered extends Way> {
  readonly ways: ReadonlyArray<Offered>;
  readonly way: Offered;
  readonly credential: ReactNode;
  readonly onChange: (way: Offered) => void;
}

export const SignInFields = <Offered extends Way>({ ways, way, credential, onChange }: SignInFieldsProps<Offered>) => (
  <>
    {ways.length > 1 && (
      <OneOf label="Sign in" options={ways.map((id) => ({ id, name: WAYS[id] }))} value={way} onChange={onChange} />
    )}
    {way === "Credential" && credential}
  </>
);

/** A credential for a server: one that there is, or a new one. */
export const useServerCredential = (
  name: string,
  { before, others = [] }: { readonly before?: CredentialRef; readonly others?: ReadonlyArray<OtherWay> } = {},
) =>
  useCredentialField({
    label: "Credential",
    before,
    kinds: ["secret", "login", "oauth"],
    ways: [NEW_TOKEN, NEW_LOGIN],
    others,
    name: `${name}-token`,
    purpose: `Signs in to the MCP server ${name}`,
  });

/** The client a person registered by hand, if they entered one. */
const clientIn = (form: FormData): McpClient | null => {
  const [id, secret] = [text(form, "clientId"), text(form, "clientSecret")];
  return id === "" ? null : { id, secret: secret === "" ? null : secret };
};

/** For servers that let in only clients that were registered with them. */
const ClientFields = ({ redirectUrl }: { readonly redirectUrl: string }) => (
  <div className="grid gap-4">
    <p className="text-muted-foreground">
      This MCP server only accepts registered clients. Register one there with this redirect address:
    </p>
    <code className="rounded-lg border bg-code p-3 font-mono text-xs break-all select-all">{redirectUrl}</code>
    <div className="grid grid-cols-2 gap-3">
      <Field label="Client ID" name="clientId" required />
      <Field
        label="Client secret"
        hint="If there is one."
        name="clientSecret"
        type="password"
        autoComplete="new-password"
      />
    </div>
  </div>
);

/** Asks the server with a credential, before it is said to be signed in with that. Answers why it does not take it. */
const refusalOf = ({ name, at }: SignedInServer, credential: CredentialRef) =>
  Effect.map(tryMcpServer({ name, at, credential }), ({ problem, scopes }) =>
    // One that is away, or broken, says nothing of the credential.
    problem !== null && ["SignIn", "Scope", "Forbidden"].includes(problem.kind)
      ? { text: showHidden(problem.text), isShort: problem.kind === "Scope", scopes }
      : undefined,
  );

/** As a server sees an account. Only that knows what it takes, so nothing is lacking before it was asked. */
const seenBy = (account: Connection, lacks: ReadonlyArray<string>): Connection => ({ ...account, lacks });

type SignedInServer = Pick<McpServer, "name" | "at" | "zones">;
/** A command is not signed in to. */
const urlOf = ({ at }: SignedInServer): string => (at._tag === "Command" ? "" : at.url);

interface McpSignInFormProps {
  readonly server: SignedInServer;
  readonly trial: McpTrial;
  readonly title: string;
  /** Whether it is there, or is added by this. */
  readonly isThere: boolean;
  /** Has the server be there, for a sign-in that ends elsewhere. */
  readonly onLeave: () => Effect.Effect<unknown, Reason>;
  /** Has it be there, and be signed in with this. */
  readonly onSignIn: (ref: CredentialRef) => Effect.Effect<unknown, Reason>;
  readonly onClose: () => void;
}

/**
 * How to sign in to a server. Where that is on the page of a service that Loft knows, with a client that somebody has to
 * register, it is by the accounts and apps there are. Everywhere else it is as the server says.
 */
export function McpSignInForm(props: McpSignInFormProps) {
  const { services } = useConnections();
  const { page, place } = props.trial;
  const [isOther, setIsOther] = useState(false);
  const service = services.find(({ id }) => id === place?.service);
  return isOther || place === null || service === undefined || page?.needsClient !== true ? (
    <AsItSays {...props} />
  ) : (
    <AtService
      {...props}
      service={service}
      address={place.address}
      onOther={() => {
        setIsOther(true);
      }}
    />
  );
}

/** With an account of the service, or by an app that Loft is there. */
function AtService({
  server,
  trial,
  title,
  service,
  address,
  onLeave,
  onSignIn,
  onOther,
  onClose,
}: McpSignInFormProps & {
  readonly service: Service;
  readonly address: string;
  readonly onOther: () => void;
}) {
  const { name, zones } = server;
  const url = urlOf(server);
  const { connections } = useConnections();
  const { run: remove } = useRemoveCredential();
  /** What the server said that an account does not reach. */
  const [short, setShort] = useState<{ readonly ref: CredentialRef; readonly scopes: ReadonlyArray<string> }>();
  const signIn = useSignIn({
    services: [service],
    address,
    settings: "mcp",
    zones,
    accounts: connections
      .filter((one) => one.service === service.id && one.address === address)
      .map((one) => seenBy(one, one.ref === short?.ref ? short.scopes : [])),
    wants: { scopes: trial.scopes, mcpServer: { name, url } },
    onLeave,
    others: [{ title: "Another way", onPress: onOther }],
  });
  const use = (ref: CredentialRef) =>
    Effect.flatMap(refusalOf(server, ref), (refusal): Effect.Effect<unknown, Reason> => {
      if (refusal === undefined) {
        return onSignIn(ref);
      }
      if (refusal.isShort) {
        setShort({ ref, scopes: refusal.scopes });
        return notDone(refusal.text);
      }
      return notDone(`${refusal.text} If it only accepts its own sign-in, choose “Another way”.`);
    });
  return (
    <ModalForm
      title={title}
      description={`You sign in at ${hostOf(address)}. ${hostOf(url)} receives a token for that account and can do everything with it that Loft can.`}
      action={signIn.action}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) =>
        Effect.flatMap(signIn.submit(form), (signedIn): Effect.Effect<unknown, Reason> =>
          signedIn === undefined || signedIn === STAYS
            ? Effect.succeed(signedIn)
            : signedIn.isNew
              ? keptIfUsed(signedIn.credential, { remove, use })
              : use(signedIn.credential),
        )
      }
    >
      {signIn.fields}
    </ModalForm>
  );
}

/** On the page that the server names, or with any credential. */
function AsItSays({
  server,
  trial: { page, place, redirectUrl },
  title,
  isThere,
  onLeave,
  onSignIn,
  onClose,
}: McpSignInFormProps) {
  const { name, zones } = server;
  const url = urlOf(server);
  const { apps, services } = useConnections();
  const hasPage = page !== null || (isThere && server.at._tag === "Address");
  const [way, setWay] = useState<"OAuth" | "Credential">(hasPage ? "OAuth" : "Credential");
  /** Said by the server only as one goes there. */
  const [clientNeeded, setClientNeeded] = useState<McpClientNeeded>();
  // That its accounts are good here too is what the person says by choosing one.
  // One in an environment takes only what is there already, as what came of a sign-in is given by the address outside.
  const elsewhere = (server.at._tag === "Address" ? waysToSignIn({ apps }, { services }) : []).flatMap((one) =>
    one._tag === "App" && (one.app.service !== place?.service || one.app.address !== place.address) ? [one] : [],
  );
  const credential = useServerCredential(name, {
    others: elsewhere.map(({ id, app }) => ({
      id,
      title: app.name,
      detail: `Sign in at ${hostOf(app.address)}`,
      isAside: true,
      fields: (
        <p className="text-muted-foreground">
          {hostOf(app.address)} opens, and brings you back when you are done. {hostOf(url)} then receives a token for
          that account.
        </p>
      ),
    })),
  });
  const { choice } = credential;
  const by = choice?._tag === "New" ? elsewhere.find(({ id }) => id === choice.way) : undefined;
  const add = isThere ? "Go" : "Add and go";
  const beside = useSignInBeside();
  const isWanted = useIsWanted();
  return (
    <ModalForm
      title={title}
      description={
        page === null
          ? isThere
            ? "Its page opens, and brings you back when you are done. Agents never see the token."
            : "It has no sign-in page. Use a token or a password you got from it."
          : `Sign in at ${hostOf(page.issuer)}, or use a token you got from it.`
      }
      action={
        beside.now !== undefined
          ? beside.action
          : way === "OAuth"
            ? `${add} to its page`
            : by === undefined
              ? isThere
                ? "Sign in"
                : "Add"
              : `${add} to ${hostOf(by.app.address)}`
      }
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) => {
        const goBeside = (opened: OpenSignIn | undefined) => {
          if (opened === undefined) {
            return undefined;
          }
          beside.begin(opened);
          return STAYS;
        };
        if (beside.now !== undefined) {
          return beside.finish(beside.now, form);
        }
        if (way === "OAuth") {
          return onLeave().pipe(
            Effect.andThen(signInToMcpServer(name, clientIn(form), isWanted)),
            Effect.map(goBeside),
            Effect.catchTag("McpClientNeeded", (needed) => {
              if (clientNeeded !== undefined || !isClientNeeded(needed)) {
                return Effect.fail(needed);
              }
              setClientNeeded(needed);
              return Effect.succeed(STAYS);
            }),
          );
        }
        if (by !== undefined) {
          const { app, method } = by;
          const opened = startSignIn(
            {
              service: app.service,
              address: app.address,
              method: method.id,
              app: app.id,
              name: null,
              zones,
              again: null,
              settings: "mcp",
              mcpServer: { name, url },
            },
            isWanted,
          );
          return onLeave().pipe(Effect.andThen(opened), Effect.map(goBeside));
        }
        return credential.save(form, (ref) =>
          Effect.flatMap(refusalOf(server, ref), (refusal): Effect.Effect<unknown, Reason> =>
            refusal === undefined ? onSignIn(ref) : notDone(refusal.text),
          ),
        );
      }}
    >
      {beside.fields ?? (
        <>
          <SignInFields
            ways={hasPage ? ["OAuth", "Credential"] : ["Credential"]}
            way={way}
            credential={credential.field}
            onChange={setWay}
          />
          {way === "OAuth" && (page?.needsClient === true || clientNeeded !== undefined) && (
            <ClientFields redirectUrl={clientNeeded?.redirectUrl ?? redirectUrl} />
          )}
        </>
      )}
    </ModalForm>
  );
}
