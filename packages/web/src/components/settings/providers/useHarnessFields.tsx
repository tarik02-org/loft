import { harnessFiles, useHarnessFiles, useSaveHarness } from "@loft/client/queries/harnesses";
import { useEnvironments } from "@loft/client/queries/lists";
import type { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import type { Harness, HarnessKind, SaveHarness } from "@loft/domain/Harness";
import { PROVIDER_NAME } from "@loft/domain/Provider";
import type { ProviderName } from "@loft/domain/Provider";
import { readReleasePlace, writeReleasePlace } from "@loft/domain/ReleasePlace";
import { NotFound } from "@loft/domain/error";
import { notDone } from "@loft/plugin/client/NotDone";
import { NEW_TOKEN } from "@loft/plugin/client/credentialEntered";
import { useCredentialField } from "@loft/plugin/kit/CredentialField";
import { useSettledDown } from "@loft/ui/useSettledDown";
import { answerOf } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Field, Labeled, text } from "@loft/ui/fields";
import { Note } from "@loft/ui/notes";
import { Select } from "@loft/ui/select";
import { useState } from "react";

const isNotFound = Schema.is(NotFound);

/** Others fall asleep, or have rules of their own for what goes out: the server refuses them. */
const canHost = ({ target, isTurnedOff }: Environment) =>
  isTurnedOff !== true && (target._tag === "Ssh" || target._tag === "Local");

const said = (form: FormData, name: string) => {
  const value = text(form, name);
  return value === "" ? null : value;
};

type From = "loft" | "repository" | "own";
const FROM: ReadonlyArray<readonly [From, string]> = [
  ["loft", "Updated by Loft"],
  ["repository", "From a repository"],
  ["own", "My own"],
];
/** Whoever types an address pauses within it too, and a host is asked each time. */
const PAUSE_MILLISECONDS = 700;

const fromOf = ({ program, repository }: Pick<Harness, "program" | "repository">): From =>
  repository !== null ? "repository" : program !== null ? "own" : "loft";

/** Where the program is that somebody signs in to: `fields` go into a form, and `save` keeps what is in them. */
export function useHarnessFields(kind: HarnessKind | undefined, harness?: Harness) {
  const hosts = useEnvironments().filter(canHost);
  const saving = useSaveHarness();
  const before = harness?.repository ?? undefined;
  const [from, setFrom] = useState<From>(harness === undefined ? "loft" : fromOf(harness));
  const [host, setHost] = useState(harness?.environmentId ?? undefined);
  const [address, setAddress] = useState(before?.address ?? "");
  /** For which repository it is, as another one has other files. */
  const [picked, setPicked] = useState({ address: before?.address, file: before?.file });
  const credential = useCredentialField({
    label: "Credential",
    none: "None",
    before: before?.credential ?? undefined,
    kinds: ["secret", "oauth"],
    ways: [NEW_TOKEN],
    name: `${kind?.id ?? "harness"}-releases`,
    purpose: `Gets ${kind?.name ?? "a harness"} from the releases of a repository`,
  });

  const place = readReleasePlace(address);
  const written = place === undefined ? undefined : writeReleasePlace(place);
  const isTyping = useSettledDown(address, PAUSE_MILLISECONDS) !== address;
  const environmentId = host ?? hosts[0]?.id;
  const { choice } = credential;
  const asked =
    from !== "repository" || written === undefined || isTyping || environmentId === undefined || choice?._tag === "New"
      ? undefined
      : {
          environmentId,
          address: written,
          credential: choice?._tag === "Stored" ? choice.ref : null,
        };
  const found = useHarnessFiles(asked);
  const file = picked.address === written && picked.file !== undefined ? picked.file : found.data?.fitting;

  const save = (form: FormData, name: ProviderName) => {
    if (kind === undefined) {
      throw new Error("The plugin for this harness is turned off");
    }
    const environment = EnvironmentId.make(text(form, "environment"));
    const keep = (repository: SaveHarness["repository"]) =>
      saving.run({
        name,
        kind: kind.id,
        environmentId: environment,
        folder: said(form, "folder"),
        program: said(form, "program"),
        repository,
      });
    if (from !== "repository") {
      return keep(null);
    }
    if (written === undefined) {
      throw new Error("Enter a repository, such as mira/rower or https://gitlab.com/mira/rower");
    }
    const use = (ref: CredentialRef | null) => {
      const own = { address: written, credential: ref };
      if (file !== undefined && file !== null) {
        return keep({ ...own, file });
      }
      // With a token that is only made now, nobody could look before.
      return Effect.flatMap(
        answerOf(() => harnessFiles({ ...own, environmentId: environment })),
        ({ fitting }) =>
          fitting === null
            ? notDone("Choose the file of the release. For that, add the token to the keychain first")
            : keep({ ...own, file: fitting }),
      );
    };
    return credential.save(form, use, () => use(null));
  };

  const files = found.data?.files ?? [];
  const isKept = file === undefined || file === null || files.some((one) => one.file === file);
  const fields = kind !== undefined && (
    <div key={kind.id} className="contents">
      {harness === undefined && <Field label="Name" name="name" required {...PROVIDER_NAME} defaultValue={kind.id} />}
      <Labeled label="Runs on" hint="Agents still work in their threads' environments.">
        {hosts.length === 0 ? (
          <Note tone="warning">Loft has no server yet that it reaches over SSH.</Note>
        ) : (
          <Select
            name="environment"
            required
            value={environmentId ?? null}
            options={hosts.map(({ id, name }) => [id, name] as const)}
            onChange={setHost}
          />
        )}
      </Labeled>
      <Field
        label="Folder"
        name="folder"
        hint="Its sign-in and threads are kept there."
        defaultValue={harness?.folder}
        placeholder="New folder"
      />
      <Labeled label="Program">
        <Select value={from} options={FROM} onChange={setFrom} />
      </Labeled>
      {from === "own" && (
        <Field
          label="Path"
          name="program"
          required
          defaultValue={harness?.program ?? ""}
          placeholder="/home/sam/bin/program"
        />
      )}
      {from === "repository" && (
        <>
          <Field
            label="Repository"
            name="repository"
            required
            placeholder="mira/rower or https://gitlab.com/mira/rower"
            value={address}
            onChange={({ currentTarget }) => {
              setAddress(currentTarget.value);
            }}
          />
          {credential.field}
          {written !== undefined && choice?._tag !== "New" && (
            <Labeled
              label={typeof found.data?.system === "string" ? `File for ${found.data.system}` : "File"}
              hint={
                found.error !== null
                  ? undefined
                  : found.data === undefined
                    ? "Newest release"
                    : `Release ${found.data.release}`
              }
            >
              {found.error === null ? (
                <Select
                  required
                  disabled={found.data === undefined}
                  value={file ?? null}
                  options={[
                    ...files.map((one) => [one.file, one.name] as const),
                    ...(isKept ? [] : [[file, file] as const]),
                  ]}
                  onChange={(next) => {
                    setPicked({ address: written, file: next });
                  }}
                />
              ) : (
                <Note tone="bad" role="alert">
                  {isNotFound(found.error)
                    ? choice?._tag === "Stored"
                      ? "This credential can't see such a repository."
                      : "This repository doesn't exist, or you need a credential to see it."
                    : found.error.message}
                </Note>
              )}
            </Labeled>
          )}
        </>
      )}
    </div>
  );
  return { fields, save };
}
