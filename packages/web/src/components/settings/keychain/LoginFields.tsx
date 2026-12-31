import type { CredentialRef } from "@loft/domain/Credential";
import type { LoginSaid, NewValue } from "@loft/domain/Keychain";
import type { Secret } from "@loft/domain/Secret";
import { readSite, siteProblem } from "@loft/domain/Site";
import type { Site } from "@loft/domain/Site";
import { useCodeNow } from "@loft/client/queries/credentials";
import { useEnvironments } from "@loft/client/queries/lists";
import { siteName } from "@loft/domain/siteWords";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { Field, FieldGroup, text, typed } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { CopyButton } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { TakeOutDialog } from "#/components/settings/keychain/TakeOutDialog.tsx";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

const siteKey = (site: Site): string => (site._tag === "Port" ? `${site.environmentId}:${site.port}` : site.address);

/** A site from what was typed or pasted. The form shows why it is none. */
function siteFrom(said: string): Site {
  const address = readSite(said);
  if (address === undefined) {
    throw new Error(siteProblem(said) ?? "This isn't the address of a site");
  }
  return { _tag: "Web", address };
}

interface LoginFieldsProps {
  /** One that is there. */
  readonly secret?: (Secret & { readonly ref: CredentialRef }) | undefined;
}

/** What a login has beside a name in the keychain, and what a form says of it. */
export function useLoginFields({ secret }: LoginFieldsProps) {
  const {
    username,
    sites: before = [],
    hasCode = false,
    previousUntil,
    passkeyAt,
    hasNoPassword = false,
  } = secret?.login ?? {};
  const [sites, setSites] = useState<ReadonlyArray<Site>>(before);
  const [isMaking, setMaking] = useState(false);
  const [code, setCode] = useState<"kept" | "entered" | "none">(hasCode ? "kept" : "none");
  const [isWithoutPasskey, setWithoutPasskey] = useState(false);
  const [copying, setCopying] = useState<"now" | "previous">();
  const isNew = secret === undefined;

  const read = (form: FormData): { readonly value: NewValue | undefined; readonly login: LoginSaid } => {
    const [name, password, site, port] = [
      text(form, "username"),
      typed(form, "password"),
      text(form, "site"),
      text(form, "port"),
    ];
    if (name === "") {
      throw new Error("Enter a user name");
    }
    const environmentId = text(form, "siteEnvironment");
    const last: ReadonlyArray<Site> =
      environmentId !== "" && port !== ""
        ? [{ _tag: "Port", environmentId: idOf(environmentId), port: Number(port) }]
        : environmentId === "" && site !== ""
          ? [siteFrom(site)]
          : [];
    const seed = text(form, "code");
    return {
      value: isMaking
        ? { _tag: "NewLogin", username: name }
        : password === ""
          ? undefined
          : { _tag: "Login", username: name, password },
      login: {
        ...(isNew ? {} : { username: name }),
        sites: [...new Map([...sites, ...last].map((one) => [siteKey(one), one])).values()],
        ...(code === "entered" && seed !== "" ? { code: seed } : code === "none" && hasCode ? { code: null } : {}),
        ...(isWithoutPasskey ? { passkey: null } : {}),
      },
    };
  };
  const environments = useEnvironments();
  const idOf = (id: string) => environments.find((one) => one.id === id)?.id ?? environmentGone();

  const fields = (
    <>
      <SitesField sites={sites} onChange={setSites} />
      <Field label="User name" name="username" required defaultValue={username ?? ""} autoComplete="off" />
      <FieldGroup label="Password" {...(isMaking ? { hint: "Loft creates one when you save." } : {})}>
        <div className="flex gap-2">
          <Input
            key={String(isMaking)}
            className="flex-1"
            name="password"
            type="password"
            aria-label="Password"
            autoComplete="new-password"
            disabled={isMaking}
            required={isNew && !isMaking}
            placeholder={
              isMaking ? "New password" : isNew || hasNoPassword ? "" : "Leave empty to keep the current one"
            }
          />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setMaking(!isMaking);
            }}
          >
            {isMaking ? "Enter one" : "Generate"}
          </Button>
          {secret !== undefined && !hasNoPassword && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCopying("now");
              }}
            >
              Copy
            </Button>
          )}
        </div>
        {previousUntil !== undefined && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            {`The previous password is kept until ${day.format(previousUntil)}.`}
            <Button
              type="button"
              variant="ghost-muted"
              size="xs"
              onClick={() => {
                setCopying("previous");
              }}
            >
              Copy
            </Button>
          </p>
        )}
      </FieldGroup>
      {passkeyAt !== undefined && !isWithoutPasskey && (
        <FieldGroup label="Passkey">
          <div className="flex items-center gap-2 text-sm">
            {`Since ${day.format(passkeyAt)}`}
            {!hasNoPassword && (
              <Button
                type="button"
                variant="ghost-muted"
                size="sm"
                onClick={() => {
                  setWithoutPasskey(true);
                }}
              >
                Remove
              </Button>
            )}
          </div>
        </FieldGroup>
      )}
      {code === "kept" && secret !== undefined ? (
        <FieldGroup label="Code">
          <div className="flex items-center gap-2">
            <CodeNow credential={secret.ref} />
            <Button
              type="button"
              variant="ghost-muted"
              size="sm"
              onClick={() => {
                setCode("entered");
              }}
            >
              Change
            </Button>
            <Button
              type="button"
              variant="ghost-muted"
              size="sm"
              onClick={() => {
                setCode("none");
              }}
            >
              Remove
            </Button>
          </div>
        </FieldGroup>
      ) : code === "entered" ? (
        <Field
          label="Key for codes"
          hint="The key the site shows next to its QR code, or otpauth://totp/…"
          name="code"
          type="password"
          autoComplete="off"
        />
      ) : (
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setCode("entered");
            }}
          >
            Add a code
          </Button>
        </div>
      )}
      <DialogPresence>
        {copying !== undefined && secret !== undefined ? (
          <TakeOutDialog
            hidden={{ ref: secret.ref, what: copying === "previous" ? "previous" : "value" }}
            called={`${copying === "previous" ? "previous password" : "password"} of ${secret.ref}`}
            wish="Copy"
            onClose={() => {
              setCopying(undefined);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
  return { fields, read };
}

const environmentGone = (): never => {
  throw new Error("This environment no longer exists. Choose another one");
};

interface SitesFieldProps {
  readonly sites: ReadonlyArray<Site>;
  readonly onChange: (sites: ReadonlyArray<Site>) => void;
}

const SITE = "";

function SitesField({ sites, onChange }: SitesFieldProps) {
  const environments = useEnvironments();
  const [environment, setEnvironment] = useState(SITE);
  return (
    <FieldGroup label="Sites" hint="Loft fills in this login only on these sites.">
      <div className="grid gap-2">
        {sites.map((site) => {
          const name = siteName(site, environments);
          return (
            <div key={siteKey(site)} className="flex items-center gap-2 rounded-lg border bg-muted/40 py-1 ps-3 pe-1">
              <span className="min-w-0 flex-1 text-sm wrap-anywhere">{name}</span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost-muted"
                aria-label={`Remove ${name}`}
                onClick={() => {
                  onChange(sites.filter((one) => one !== site));
                }}
              >
                <XIcon />
              </Button>
            </div>
          );
        })}
        <div className="flex flex-wrap gap-2">
          {environment === SITE ? (
            <Input
              key={sites.length}
              className="min-w-40 flex-1"
              name="site"
              aria-label="Another site"
              placeholder="example.com or *.example.com"
            />
          ) : (
            <Input
              key={environment}
              className="min-w-24 flex-1"
              name="port"
              type="number"
              min={1}
              max={65_535}
              aria-label="Port"
              placeholder="5173"
            />
          )}
          {environments.length > 0 && (
            <Select
              aria-label="Where it is"
              className="w-auto"
              value={environment}
              options={[
                [SITE, "On the web"],
                ...environments.map(({ id, name }): [string, string] => [id, `Port on ${name}`]),
              ]}
              onChange={setEnvironment}
            />
          )}
          <input type="hidden" name="siteEnvironment" value={environment} />
        </div>
      </div>
    </FieldGroup>
  );
}

/** The code of now, with a new one as soon as it is over. */
export function CodeNow({ credential }: { readonly credential: CredentialRef }) {
  const { data, error } = useCodeNow(credential);
  if (error !== null) {
    return <span className="text-sm text-error-foreground">{error.message}</span>;
  }
  const { code = "" } = data ?? {};
  return (
    <span className="flex items-center gap-1">
      <code className="min-w-16 font-mono text-base tabular-nums">{code}</code>
      <CopyButton text={code} label="Copy code" disabled={code === ""} />
    </span>
  );
}
