import { NEW_LOGIN, NEW_TEXT } from "@loft/plugin/client/credentialEntered";
import { useZones } from "@loft/plugin/client/known";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { useIsUsableHere } from "@loft/plugin/kit/usableHere";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { FORM_WIDTH, Modal, ModalForm } from "@loft/ui/dialogs";
import { Field, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { Spinner } from "@loft/ui/spinner";
import { Things } from "@loft/ui/Things";
import { CheckIcon, WaypointsIcon } from "lucide-react";
import { useState } from "react";

import { HOW_TO_WRITE_IT, isTunnel, PROXY_NAMES, proxyAddress } from "../Way.ts";
import type { Proxy } from "../Way.ts";
import { useProxies, useRemoveProxy, useSaveProxy, useTryProxy } from "./aperture.ts";
import { isInNone, lackedBy, notForSaid, zonesInRow } from "@loft/domain/Zones";

const NO_PROXIES: ReadonlyArray<Proxy> = [];

/** Those that browsers may go out through. */
export function Proxies() {
  const { data, error } = useProxies();
  const zones = useZones();
  const isUsableHere = useIsUsableHere();
  const remove = useRemoveProxy();
  return (
    <Things
      id="proxies"
      title="Proxies"
      words="socks vpn network address ip way out"
      things={(data ?? NO_PROXIES).filter((one) => isUsableHere(one.zones))}
      error={error}
      empty={data === undefined ? null : "No proxies yet."}
      keyOf={({ id }) => id}
      iconOf={() => WaypointsIcon}
      nameOf={({ name }) => name}
      detail={({ address, credential, zones: own }) =>
        [address, ...(credential === null ? [] : [credential]), ...zonesInRow(own, zones)].join(" · ")
      }
      dialog={(proxy, onClose) => <ProxyDialog proxy={proxy} onClose={onClose} />}
      warning={() => "Browsers that use it will be offline until you choose another connection."}
      onRemove={({ id }) => remove.run({ id })}
    />
  );
}

interface ProxyDialogProps {
  /** Without one, a new one. */
  readonly proxy: Proxy | undefined;
  readonly onClose: () => void;
}

function ProxyDialog({ proxy, onClose }: ProxyDialogProps) {
  const known = useZones();
  const save = useSaveProxy();
  const trying = useTryProxy();
  const [name, setName] = useState(proxy?.name ?? "");
  const [address, setAddress] = useState(proxy?.address ?? "");
  const { zones, field: zonesField } = useZonesField({ of: "use", first: proxy?.zones });
  const hadToken = proxy !== undefined && isTunnel(proxy.address);
  const before = proxy?.credential ?? undefined;
  const forIt = {
    purpose: `Lets browsers through the proxy ${name}`,
    // One in no zone is there for what the server does itself, as this.
    whyNot: (one) => (isInNone(one.zones) ? undefined : notForSaid(lackedBy(zones, one.zones), known)),
  } satisfies Partial<Parameters<typeof useCredentialField>[0]>;
  const login = useCredentialField({
    ...forIt,
    label: "Login",
    none: "None",
    before: hadToken ? undefined : before,
    kinds: ["login"],
    ways: [NEW_LOGIN],
    name: `${name || "proxy"}-login`,
  });
  const token = useCredentialField({
    ...forIt,
    label: "Token",
    before: hadToken ? before : undefined,
    kinds: ["secret"],
    ways: [NEW_TEXT],
    name: `${name || "proxy"}-token`,
  });
  const isToken = isTunnel(address);
  const { choice, field, save: saved } = isToken ? token : login;
  const said = proxyAddress(address);
  const chosen = choice?._tag === "Stored" ? choice.ref : null;
  // A new one is in the keychain only once the proxy is added.
  const canBeTried = said !== undefined && choice?._tag !== "New" && (chosen !== null || !isToken) && !trying.isPending;
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      <ModalForm
        title={proxy?.name ?? "New proxy"}
        action={proxy === undefined ? "Add" : "Save"}
        onCancel={onClose}
        onSaved={onClose}
        onSubmit={(form) => {
          if (said === undefined) {
            throw new Error(HOW_TO_WRITE_IT);
          }
          const saveWith = (credential: Proxy["credential"]) =>
            save.run({
              id: proxy?.id ?? null,
              name: name.trim(),
              address: text(form, "address"),
              credential,
              zones,
            });
          return saved(form, saveWith, () => saveWith(null));
        }}
      >
        <Field
          label="Name"
          required
          {...PROXY_NAMES}
          placeholder="office"
          value={name}
          onChange={({ currentTarget }) => {
            setName(currentTarget.value);
          }}
        />
        <Field
          label="Address"
          name="address"
          required
          placeholder="socks5://proxy.example.com:1080"
          value={address}
          onChange={({ currentTarget }) => {
            setAddress(currentTarget.value);
            trying.reset();
          }}
        />
        {field}
        {zonesField}
        <div className="flex min-h-8 flex-wrap items-center gap-3">
          <Button
            size="sm"
            variant="outline"
            disabled={!canBeTried}
            onClick={() => {
              trying.mutate({ address, credential: chosen, zones }, { failed: SHOWN_HERE });
            }}
          >
            {trying.isPending && <Spinner size="sm" />}
            Test
          </Button>
          {trying.data !== undefined && (
            <span role="status" className="flex items-center gap-1.5 text-sm">
              <CheckIcon aria-hidden className="size-4 shrink-0 text-success-foreground" />
              {`Sites see ${trying.data}`}
            </span>
          )}
          {trying.error !== null && <Note tone="bad">{trying.error.message}</Note>}
        </div>
      </ModalForm>
    </Modal>
  );
}
