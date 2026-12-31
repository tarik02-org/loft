import * as Effect from "effect/Effect";
import type { OAuthApp, Service } from "@loft/domain/Connection";
import {
  AddressField,
  AppFields,
  appIn,
  CallbackField,
  needCallback,
  OTHER,
  useHowFields,
  useOtherFields,
} from "@loft/plugin/kit/AppFields";
import { knownAddresses, waysToSignIn } from "@loft/plugin/kit/signInWays";
import { FormDialog } from "@loft/ui/dialogs";
import { Field, OneOf, text } from "@loft/ui/fields";
import * as Redacted from "effect/Redacted";
import { useState } from "react";

import {
  NO_CONNECTIONS,
  useChangeApp,
  useConnections,
  useCreateApp,
  useSaveService,
} from "@loft/client/queries/connections";

/** An app without signing in by it yet. */
export function NewAppDialog({ onClose }: { readonly onClose: () => void }) {
  const connections = useConnections().data ?? NO_CONNECTIONS;
  const create = useCreateApp();
  const saveService = useSaveService();
  const other = useOtherFields();
  const onPage = waysToSignIn({ apps: [] }, { services: connections.services }).flatMap((way) =>
    way._tag === "NewApp" ? way.places : [],
  );
  const [chosen, setChosen] = useState<Service["id"]>();
  const [written, setWritten] = useState<string>();
  const found = chosen === OTHER.id ? undefined : (onPage.find(({ service }) => service.id === chosen) ?? onPage[0]);
  const address = found && (found.method.address ?? written ?? found.service.address);
  return (
    <FormDialog
      title="New OAuth app"
      description="What Loft is registered as at a service. Any number of accounts can sign in with it."
      action="Add"
      onClose={onClose}
      onSubmit={(form) =>
        Effect.flatMap(
          found === undefined ? saveService.run(other.read(form)) : Effect.succeed(found.service),
          (service) => create.run(appIn(form, { service, address: address ?? service.address })),
        )
      }
    >
      {onPage.length > 0 && (
        <OneOf
          label="Service"
          options={[...onPage.map(({ service: { id, name } }) => ({ id, name })), OTHER]}
          value={found?.service.id ?? OTHER.id}
          onChange={(id) => {
            setChosen(id);
            setWritten(undefined);
          }}
        />
      )}
      {found === undefined || address === undefined ? (
        other.fields
      ) : (
        <>
          {found.service.isElsewhere && found.method.address === null && (
            <AddressField known={knownAddresses(found.service, connections)} value={address} onChange={setWritten} />
          )}
          <AppFields service={found.service} method={found.method} address={address} />
        </>
      )}
    </FormDialog>
  );
}

interface AppDialogProps {
  readonly app: OAuthApp;
  readonly service: Service | undefined;
  readonly onClose: () => void;
}

/** What can be changed of an app. Another client ID is another app, as those who signed in by it know it by that. */
export function AppDialog({ app, service, onClose }: AppDialogProps) {
  const change = useChangeApp();
  const saveService = useSaveService();
  const [callback, setCallback] = useState(app.callback ?? "");
  const other = service?.other;
  const how = useHowFields(other);
  return (
    <FormDialog
      title={app.name}
      description={`At ${new URL(app.address).host}, with the client ID ${app.clientId}.`}
      onClose={onClose}
      onSubmit={(form) => {
        const [name, secret] = [text(form, "name"), text(form, "secret")];
        const changed = change.run({
          id: app.id,
          ...(name === app.name ? {} : { name }),
          ...(secret === "" ? {} : { secret: Redacted.make(secret) }),
          callback: callback === "" ? null : needCallback(callback),
        });
        return other === undefined
          ? changed
          : Effect.andThen(saveService.run({ ...other, ...how.read(form) }), changed);
      }}
    >
      <Field label="Name" name="name" required maxLength={100} defaultValue={app.name} />
      <Field
        label="New client secret"
        name="secret"
        type="password"
        autoComplete="new-password"
        hint={app.hasSecret ? "Leave empty to keep the current one." : "None yet."}
      />
      <CallbackField value={callback} onChange={setCallback} />
      {other !== undefined && how.fields}
    </FormDialog>
  );
}
