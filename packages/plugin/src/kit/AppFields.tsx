import { addressOf, isCallback, isEndpoint, isScope, pageAt, ServiceId } from "@loft/domain/Connection";
import type { NewOAuthApp, OtherService, Service } from "@loft/domain/Connection";
import { isThisMachine } from "@loft/domain/networks";
import { CALLBACKS } from "@loft/domain/wayBack";
import { homeAddress } from "@loft/ui/homeAddress";
import { Button } from "@loft/ui/button";
import { Field, OneOf, SwitchField, text } from "@loft/ui/fields";
import { CopyButton } from "@loft/ui/parts";
import * as Redacted from "effect/Redacted";
import { useId, useState } from "react";
import type { ReactNode } from "react";

import type { OAuthMethod } from "./signInWays.ts";

/** Where services send a person back to who has signed in on their page, which an app there has to name. */
export const wayBackHere = (): string => `${homeAddress()}${CALLBACKS.service}`;

export const hostOf = (address: string): string => URL.parse(address)?.host ?? address;

export const needAddress = (written: string): string => {
  const address = addressOf(written);
  if (address === undefined) {
    throw new Error("Enter the full address, such as https://git.example.com");
  }
  return address;
};

/** Leads to a page of the service, if its address is one. */
export function ServicePage({
  address,
  page,
  children,
}: {
  readonly address: string;
  readonly page: string | null;
  readonly children: ReactNode;
}) {
  const known = addressOf(address);
  return known === undefined || page === null ? (
    children
  ) : (
    <a
      href={pageAt(known, page)}
      target="_blank"
      rel="noopener noreferrer"
      className="text-primary underline-offset-4 hover:underline"
    >
      {children}
    </a>
  );
}

/** The address of a service, or of a person's own server of it. */
export const AddressField = ({
  known,
  value,
  onChange,
}: {
  /** Offered as somebody writes. */
  readonly known: ReadonlyArray<string>;
  readonly value: string;
  readonly onChange: (address: string) => void;
}) => {
  const listId = useId();
  return (
    <>
      <Field
        label="Address"
        type="url"
        required
        pattern="https?://\S+"
        list={listId}
        value={value}
        onChange={({ target }) => {
          onChange(target.value);
        }}
      />
      <datalist id={listId}>
        {known.map((address) => (
          <option key={address}>{address}</option>
        ))}
      </datalist>
    </>
  );
};

interface AppFieldsProps {
  /** None for one that is described beside this. */
  readonly service: Pick<Service, "id" | "name"> | undefined;
  readonly method: Pick<OAuthMethod, "hint" | "page" | "needsSecret">;
  readonly address: string;
}

/** What is known of a service that a person describes. */
const NOTHING_KNOWN: AppFieldsProps = {
  service: undefined,
  method: { hint: "", page: null, needsSecret: false },
  address: "",
};

export const needCallback = (written: string): string => {
  if (!isCallback(written)) {
    throw new Error("Enter the full redirect address, such as http://localhost:4400/back");
  }
  return written;
};

/** Many services take only `https`, or an address of the person's own machine. */
const isTaken = ({ protocol, hostname }: Location): boolean => protocol === "https:" || isThisMachine(hostname);

interface CallbackFieldProps {
  readonly value: string;
  readonly onChange: (address: string) => void;
}

/** Another address to come back to than that of Loft. It is there by itself where services may not take that. */
export function CallbackField({ value, onChange }: CallbackFieldProps) {
  const [isOpen, setIsOpen] = useState(value !== "" || !isTaken(window.location));
  return isOpen ? (
    <Field
      label="Another redirect address"
      name="callback"
      type="url"
      pattern="https?://\S+"
      maxLength={2000}
      value={value}
      onChange={({ target }) => {
        onChange(target.value);
      }}
      placeholder={`http://localhost:4400${CALLBACKS.service}`}
      hint="For services that only accept https or localhost. Nothing has to run there: you paste the address you end up at into Loft."
    />
  ) : (
    <Button
      size="xs"
      variant="ghost-muted"
      className="-ms-2 justify-self-start"
      onClick={() => {
        setIsOpen(true);
      }}
    >
      Another redirect address…
    </Button>
  );
}

/** A new app: a person registers Loft at the service by hand, and enters here what that gives. */
export function AppFields({ service, method, address }: AppFieldsProps) {
  const [callback, setCallback] = useState("");
  const redirectUrl = callback === "" ? wayBackHere() : callback;
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <p className="text-muted-foreground">
          {service?.name ?? "The service"} only accepts registered apps.{" "}
          <ServicePage address={address} page={method.page}>
            Register Loft there
          </ServicePage>{" "}
          once, with this redirect address. {method.hint}
        </p>
        <div className="flex items-start gap-1 rounded-lg border bg-code py-1.5 ps-3 pe-1.5">
          <code className="min-w-0 flex-1 py-1 font-mono text-xs break-all select-all">{redirectUrl}</code>
          <CopyButton text={redirectUrl} label="Copy address" size="icon-xs" />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client ID" name="clientId" required />
        <Field
          label={method.needsSecret ? "Client secret" : "Client secret, if any"}
          name="clientSecret"
          type="password"
          autoComplete="new-password"
          required={method.needsSecret}
        />
      </div>
      {service !== undefined && (
        <Field label="App name" name="appName" maxLength={100} placeholder={`${service.name} · ${hostOf(address)}`} />
      )}
      <CallbackField value={callback} onChange={setCallback} />
    </div>
  );
}

const SECRET_IN = [
  { id: "post", name: "In the form" },
  { id: "basic", name: "In a header" },
] as const;

const scopesIn = (form: FormData): ReadonlyArray<string> => {
  const scopes = text(form, "scopes")
    .split(/[\s,]+/)
    .filter((scope) => scope !== "");
  const wrong = scopes.find((scope) => !isScope(scope));
  if (wrong !== undefined) {
    throw new Error(`${wrong} isn't a valid scope. Scopes have only letters, digits and signs, without quotes.`);
  }
  return scopes;
};

const WHO_FIELD = { label: "Field with the name", name: "whoField", maxLength: 100 } as const;

/** How one signs in to a service that no plugin knows: what a person may change of it later. */
export function useHowFields(before?: OtherService) {
  const [pkce, setPkce] = useState(before?.pkce ?? true);
  const [secretIn, setSecretIn] = useState<OtherService["secretIn"]>(before?.secretIn ?? "post");
  return {
    fields: (
      <>
        <Field
          label="Scopes"
          name="scopes"
          hint={`Separated by spaces, as the service names them.${before === undefined ? "" : " They apply to all OAuth apps at this service."}`}
          defaultValue={before?.scopes.join(" ")}
        />
        <SwitchField label="PKCE" hint="Turn off only if the service refuses it." checked={pkce} onChange={setPkce} />
        <OneOf label="Send client secret" options={SECRET_IN} value={secretIn} onChange={setSecretIn} />
        {before !== undefined && before.who !== null && (
          <Field
            {...WHO_FIELD}
            required
            defaultValue={before.who.field}
            hint={`In the answer from ${before.who.at}.`}
          />
        )}
      </>
    ),
    read: (form: FormData): Pick<OtherService, "scopes" | "pkce" | "secretIn" | "who"> => ({
      scopes: scopesIn(form),
      pkce,
      secretIn,
      who: before === undefined || before.who === null ? null : { ...before.who, field: text(form, WHO_FIELD.name) },
    }),
  };
}

/** Where a service says who is signed in, if a person knows it. */
const whoIn = (form: FormData): OtherService["who"] => {
  const [at, field] = [text(form, "whoUrl"), text(form, WHO_FIELD.name)];
  if (at === "") {
    return null;
  }
  if (field === "") {
    throw new Error(`${WHO_FIELD.label}: enter the field that has the user name`);
  }
  return { at: needEndpoint("User info address", at), field };
};

const needEndpoint = (label: string, written: string): string => {
  if (!isEndpoint(written)) {
    throw new Error(`${label}: it needs https, unless it is on the machine that Loft runs on`);
  }
  return written;
};

/** A service that no plugin knows, with an app there. */
export function useOtherFields() {
  const { fields, read } = useHowFields();
  return {
    fields: (
      <>
        <Field label="Service name" name="serviceName" required maxLength={60} />
        <Field
          label="Sign-in address"
          name="authorizeUrl"
          type="url"
          required
          pattern="https?://\S+"
          placeholder="https://id.example.com/oauth/authorize"
        />
        <Field
          label="Token address"
          name="tokenUrl"
          type="url"
          required
          pattern="https?://\S+"
          placeholder="https://id.example.com/oauth/token"
          hint="The client secret is sent only there."
        />
        {fields}
        <div className="grid gap-1.5">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field
              label="User info address"
              name="whoUrl"
              type="url"
              pattern="https?://\S+"
              placeholder="https://id.example.com/userinfo"
            />
            <Field {...WHO_FIELD} placeholder="login, or data.name" />
          </div>
          <p className="text-xs text-muted-foreground">
            Optional. Without it, Loft adds a new account each time you sign in.
          </p>
        </div>
        <AppFields {...NOTHING_KNOWN} />
      </>
    ),
    read: (form: FormData): OtherService => ({
      name: text(form, "serviceName"),
      authorize: needEndpoint("Sign-in address", text(form, "authorizeUrl")),
      token: needEndpoint("Token address", text(form, "tokenUrl")),
      ...read(form),
      who: whoIn(form),
    }),
  };
}

/** Beside the services that one can choose. */
export const OTHER: Pick<Service, "id" | "name"> = { id: ServiceId.make("other"), name: "Other" };

export const appIn = (
  form: FormData,
  { service, address }: { readonly service: Pick<Service, "id">; readonly address: string },
): NewOAuthApp => {
  const [name, secret, callback] = [text(form, "appName"), text(form, "clientSecret"), text(form, "callback")];
  return {
    name: name === "" ? null : name,
    service: service.id,
    address: needAddress(address),
    clientId: text(form, "clientId"),
    secret: secret === "" ? null : Redacted.make(secret),
    ...(callback === "" ? {} : { callback: needCallback(callback) }),
  };
};
