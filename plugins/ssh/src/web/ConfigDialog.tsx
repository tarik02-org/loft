import type { CredentialRef } from "@loft/domain/Credential";
import type { Zones } from "@loft/domain/Zones";
import { useZonesField } from "@loft/plugin/kit/ZonesField";
import { FORM_WIDTH, Modal, ModalForm, STAYS } from "@loft/ui/dialogs";
import { Field, FieldGroup, text } from "@loft/ui/fields";
import { Textarea } from "@loft/ui/textarea";
import * as Plural from "@loft/utils/Plural";
import * as PosixPath from "@loft/utils/PosixPath";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { useEffect, useRef, useState } from "react";

import { USER } from "../Host.ts";
import type { FoundHost } from "../Host.ts";
import { placeOf, through } from "../client/hostRows.ts";
import { useAddHosts, useHosts, useReadConfig } from "../client/hosts.ts";
import { useKeyField } from "./useKeyField.tsx";

/** Takes hosts of a config that the person pastes. */
export function ConfigDialog({ onClose }: { readonly onClose: () => void }) {
  const [found, setFound] = useState<ReadonlyArray<FoundHost>>();
  const read = useReadConfig();
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {found === undefined ? (
        <ModalForm
          title="Hosts from ~/.ssh/config"
          action="Continue"
          onCancel={onClose}
          onSaved={onClose}
          onSubmit={(form) =>
            Effect.map(read(text(form, "config")), (hosts) => {
              setFound(hosts);
              return STAYS;
            })
          }
        >
          <Textarea
            name="config"
            required
            rows={12}
            aria-label="Config"
            className="font-mono text-xs"
            placeholder={"Host web-1\n  HostName 10.0.4.11\n  User deploy\n  ProxyJump bastion"}
          />
        </ModalForm>
      ) : (
        <Choosing found={found} onClose={onClose} />
      )}
    </Modal>
  );
}

/** Saves the key of a field, and goes on with it. */
type SaveKey = <A>(
  form: FormData,
  use: (ref: CredentialRef | null) => Effect.Effect<A, Reason>,
) => Effect.Effect<A, Reason>;

/** What the field for the key of hosts is called that name no file. */
const OTHERS = "";

interface ChoosingProps {
  readonly found: ReadonlyArray<FoundHost>;
  readonly onClose: () => void;
}

function Choosing({ found, onClose }: ChoosingProps) {
  const hosts = useHosts();
  const add = useAddHosts();
  const { zones, field: zonesField } = useZonesField({ of: "use" });
  const whyNot = ({ name, whyNot: why }: FoundHost) =>
    hosts.some((host) => host.name.toLowerCase() === name.toLowerCase()) ? "Already added" : (why ?? undefined);
  const possible = found.filter((host) => whyNot(host) === undefined);
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const wanted = possible.filter(({ name }) => !left.has(name));
  const files = [...new Set(wanted.map(({ keyFile }) => keyFile ?? OTHERS))];
  const saves = useRef(new Map<string, SaveKey>());
  const nameless = wanted.filter(({ user }) => user === null);
  return (
    <ModalForm
      title="Hosts from ~/.ssh/config"
      action={wanted.length === 0 ? null : `Add ${Plural.count(wanted.length, "host")}`}
      onCancel={onClose}
      onSaved={onClose}
      onSubmit={(form) => {
        const [group, user] = [text(form, "group"), text(form, "user")];
        const addWith = (keys: ReadonlyMap<string, CredentialRef | null>) =>
          add.run(
            wanted.map((host) => ({
              name: host.name,
              address: host.address,
              port: host.port,
              user: host.user ?? user,
              credential: keys.get(host.keyFile ?? OTHERS) ?? null,
              jumps: host.jumps,
              group: group === "" ? null : group,
              about: "",
              zones,
            })),
          );
        // One within the other: a key that was made for them goes again if they are not added.
        const saveAll = files.reduceRight<
          (keys: ReadonlyMap<string, CredentialRef | null>) => Effect.Effect<unknown, Reason>
        >(
          (next, file) => (keys) => {
            const save = saves.current.get(file);
            return save === undefined ? next(keys) : save(form, (ref) => next(new Map([...keys, [file, ref]])));
          },
          addWith,
        );
        return saveAll(new Map());
      }}
    >
      <FieldGroup label="Hosts">
        <div className="max-h-72 divide-y divide-border/50 overflow-y-auto rounded-lg border">
          {found.map((host) => {
            const why = whyNot(host);
            return (
              <label
                key={host.name}
                className="flex min-h-9 cursor-pointer items-center gap-2.5 px-3 py-1.5 has-disabled:cursor-default has-disabled:opacity-64 max-sm:min-h-11"
              >
                <input
                  type="checkbox"
                  className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-default max-sm:size-5"
                  disabled={why !== undefined}
                  checked={why === undefined && !left.has(host.name)}
                  onChange={() => {
                    setLeft(
                      (before) =>
                        new Set(
                          before.has(host.name)
                            ? [...before].filter((one) => one !== host.name)
                            : [...before, host.name],
                        ),
                    );
                  }}
                />
                <span className="shrink-0">{host.name}</span>
                <span className="min-w-0 flex-1 truncate text-end text-xs text-muted-foreground">
                  {why ?? [placeOf(host), through(host.jumps)].filter(Boolean).join(" · ")}
                </span>
              </label>
            );
          })}
        </div>
      </FieldGroup>
      {files.map((file, at) => (
        <KeyOfFile
          key={file}
          file={file}
          isAlone={files.length === 1}
          among={`key${at}`}
          zones={zones}
          hold={(save) => {
            const all = saves.current;
            all.set(file, save);
            return () => {
              all.delete(file);
            };
          }}
        />
      ))}
      {nameless.length > 0 && (
        <Field
          label="User"
          hint={`The config has no user for ${nameless.map(({ name }) => name).join(", ")}.`}
          name="user"
          required
          {...USER}
        />
      )}
      <Field label="Group" name="group" placeholder="None" />
      {zonesField}
    </ModalForm>
  );
}

interface KeyOfFileProps {
  readonly file: string;
  readonly isAlone: boolean;
  readonly among: string;
  readonly zones: Zones;
  /** Has the form save with it, until what this answers is called. */
  readonly hold: (save: SaveKey) => () => void;
}

/** The config only names the file of a key, so the person says which one it is. */
function KeyOfFile({ file, isAlone, among, zones, hold }: KeyOfFileProps) {
  const { field, save } = useKeyField({
    label: file === OTHERS ? (isAlone ? "Key or password" : "Key or password for the others") : file,
    ...(file === OTHERS ? {} : { hint: "The config only has the path of the key. Choose or enter the key." }),
    name: file === OTHERS ? "hosts-key" : PosixPath.name(file),
    purpose: file === OTHERS ? "Signs in at hosts" : `Signs in at hosts, from ${file}`,
    zones,
    among,
  });
  useEffect(() =>
    hold((form, use) =>
      save(
        form,
        (ref) => use(ref),
        () => use(null),
      ),
    ),
  );
  return field;
}
