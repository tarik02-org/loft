import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { isAgentProtocol, ProviderUnavailable, PROVIDER_NAME, ProviderName } from "@loft/domain/Provider";
import type { Provider, ProviderHeader, ProviderKey } from "@loft/domain/Provider";
import type { HarnessKindId } from "@loft/domain/Harness";
import { otherKind } from "@loft/plugin/kit/credentialChoice";
import { CredentialPicker } from "@loft/plugin/kit/CredentialField";
import type { CredentialChoice } from "@loft/plugin/kit/CredentialField";
import { Button } from "@loft/ui/button";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, FieldGroup, Labeled, SwitchField, text } from "@loft/ui/fields";
import { Input } from "@loft/ui/input";
import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { useHarnessKinds } from "@loft/client/queries/harnesses";
import { useHarnesses, useProviders } from "@loft/client/queries/lists";
import { NO_CONNECTIONS, useConnections } from "@loft/client/queries/connections";
import { useProviderPresets, useSaveProvider } from "@loft/client/queries/models";
import { Select } from "@loft/ui/select";
import { useHarnessFields } from "#/components/settings/providers/useHarnessFields.tsx";
import { AGENT_PROTOCOL_OPTIONS } from "@loft/client/models/providerModels";

const isUnavailable = Schema.is(ProviderUnavailable);

interface Header {
  readonly id: string;
  readonly name: string;
  /** One that the server has already. */
  readonly isKept: boolean;
}

interface ProviderDialogProps {
  /** Without one, a new provider. */
  readonly provider?: Provider;
  readonly onSaved?: (name: ProviderName) => void;
  readonly onClose: () => void;
}

export function ProviderDialog({ provider, onSaved, onClose }: ProviderDialogProps) {
  const providers = useProviders();
  const connections = useConnections().data ?? NO_CONNECTIONS;
  const presets = useProviderPresets();
  const kinds = useHarnessKinds();
  const harnesses = useHarnesses();
  const save = useSaveProvider();
  /** Of a service that is well known, or of a program with an account of its own. */
  const [presetId, setPresetId] = useState<ProviderName | HarnessKindId | "">("");
  const kind = kinds.find(({ id }) => id === presetId);
  const ofHarness = useHarnessFields(kind);
  const preset = presets.find(({ id }) => id === presetId);
  const [key, setKey] = useState<CredentialChoice>(
    provider === undefined
      ? { _tag: "New", way: "key" }
      : provider.credential !== null
        ? { _tag: "Stored", ref: provider.credential }
        : // It may have had one that cannot be read.
          provider.isBroken === true
          ? { _tag: "New", way: "key" }
          : { _tag: "None" },
  );
  const [headers, setHeaders] = useState<ReadonlyArray<Header>>(() =>
    (provider?.headers ?? []).map((name) => ({ id: name, name, isKept: true })),
  );
  const [offersAll, setOffersAll] = useState(provider?.offersAll ?? true);
  const [refused, setRefused] = useState(false);

  const keyIn = (form: FormData): ProviderKey => (key._tag === "New" ? { _tag: "New", value: text(form, "key") } : key);

  return (
    <FormDialog
      title={provider?.name ?? "New provider"}
      description={
        kind === undefined
          ? "Where models come from: a vendor, or a gateway in front of several. The key stays on Loft's server."
          : `You sign in to ${kind.name} yourself, on the server it runs on.`
      }
      action={refused ? "Save anyway" : "Save"}
      onMended={() => {
        setRefused(false);
      }}
      onClose={onClose}
      onSubmit={(form) => {
        const name = provider?.name ?? ProviderName.make(text(form, "name"));
        const isTaken =
          providers.some((one) => one.name === name && one.variable === null) ||
          harnesses.some((one) => one.name === name);
        if (provider === undefined && isTaken) {
          throw new Error("A provider with this name already exists");
        }
        if (kind !== undefined) {
          return Effect.map(ofHarness.save(form, name), () => onSaved?.(name));
        }
        const protocol = text(form, "protocol");
        const given = headers.map(({ id, name: kept, isKept }): ProviderHeader => {
          const value = text(form, `value ${id}`);
          return { name: isKept ? kept : text(form, `header ${id}`), ...(value === "" ? {} : { value }) };
        });
        const saved = {
          name,
          baseUrl: text(form, "baseUrl"),
          protocol: isAgentProtocol(protocol) ? protocol : null,
          key: keyIn(form),
          headers: given,
          offersAll,
          ...(refused ? { anyway: true as const } : {}),
        };
        return save.run(saved).pipe(
          Effect.tapError((error) =>
            Effect.sync(() => {
              setRefused(isUnavailable(error));
            }),
          ),
          Effect.map(() => onSaved?.(name)),
        );
      }}
    >
      {/* What was refused is asked again once it is something else. */}
      <div
        className="contents"
        onChange={() => {
          setRefused(false);
        }}
      >
        {provider === undefined && (
          <Labeled label="Provider">
            <Select<ProviderName | HarnessKindId | "">
              value={presetId}
              options={[
                ["", "Another one, or a gateway"],
                ...(kinds.length === 0
                  ? []
                  : [{ heading: "With your own account", options: kinds.map(({ id, name }) => [id, name] as const) }]),
                ...(kinds.length === 0
                  ? presets.map(({ id, name }) => [id, name] as const)
                  : [{ heading: "With an API key", options: presets.map(({ id, name }) => [id, name] as const) }]),
              ]}
              onChange={(next) => {
                setRefused(false);
                setPresetId(next);
              }}
            />
          </Labeled>
        )}
        {ofHarness.fields}
        {kind === undefined && (
          <>
            <div key={presetId} className="contents">
              {provider === undefined && (
                <Field
                  label="Name"
                  name="name"
                  required
                  {...PROVIDER_NAME}
                  defaultValue={preset?.id ?? ""}
                  placeholder="cpa"
                />
              )}
              <Field
                label="Address"
                name="baseUrl"
                type="url"
                required
                defaultValue={provider?.baseUrl ?? preset?.baseUrl}
                placeholder="https://cpa.example.com"
              />
              <Labeled
                label="Protocol"
                hint="A gateway may support several. You can set another one for a single model."
              >
                <Select
                  name="protocol"
                  defaultValue={provider?.protocol ?? preset?.protocol ?? ""}
                  options={[["", "Automatic"], ...AGENT_PROTOCOL_OPTIONS]}
                  onChange={() => {
                    setRefused(false);
                  }}
                />
              </Labeled>
            </div>
            <CredentialPicker
              label="Key"
              none="None"
              choice={key}
              ways={[{ id: "key", title: "New key" }]}
              whyNot={otherKind(["secret", "login", "oauth"], connections)}
              onChange={(chosen) => {
                setRefused(false);
                setKey(chosen);
              }}
            >
              <Field label="API key" name="key" type="password" autoComplete="new-password" required />
            </CredentialPicker>
            <FieldGroup label="Extra headers">
              {headers.map(({ id, name, isKept }) => (
                <div key={id} className="flex items-center gap-2">
                  <Input
                    name={`header ${id}`}
                    aria-label="Name of the header"
                    required
                    readOnly={isKept}
                    defaultValue={name}
                    placeholder="X-Team"
                    className="w-44 shrink-0"
                  />
                  <Input
                    name={`value ${id}`}
                    aria-label="Value of the header"
                    type="password"
                    autoComplete="new-password"
                    required={!isKept}
                    placeholder={isKept ? "Unchanged" : "Value"}
                  />
                  <Button
                    size="icon-sm"
                    variant="ghost-muted"
                    aria-label="Remove the header"
                    onClick={() => {
                      setRefused(false);
                      setHeaders(headers.filter((one) => one.id !== id));
                    }}
                  >
                    <XIcon />
                  </Button>
                </div>
              ))}
              <Button
                size="xs"
                variant="ghost-muted"
                className="justify-self-start"
                onClick={() => {
                  setRefused(false);
                  setHeaders([...headers, { id: crypto.randomUUID(), name: "", isKept: false }]);
                }}
              >
                <PlusIcon />
                Add a header
              </Button>
            </FieldGroup>
            <SwitchField
              label="Offer all models"
              hint="Otherwise only the ones you turn on. This also applies to new models."
              checked={offersAll}
              onChange={(offers) => {
                setRefused(false);
                setOffersAll(offers);
              }}
            />
          </>
        )}
      </div>
    </FormDialog>
  );
}
