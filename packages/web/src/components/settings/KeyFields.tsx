import * as UrlPath from "@loft/utils/UrlPath";
import { unheard } from "@loft/utils/answering";
import { NOT_SIGNED } from "@loft/domain/CommitSettings";
import type { CommitSettings } from "@loft/domain/CommitSettings";
import type { Credential } from "@loft/domain/Credential";
import { COMMIT } from "@loft/domain/KeyUse";
import { keyChain } from "@loft/domain/Permission";
import { heardIn, sayingsIn } from "@loft/domain/Policy";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { ProjectId } from "@loft/domain/Project";
import type { ZoneId } from "@loft/domain/Zone";
import { isIn } from "@loft/domain/Zones";
import { usePublicKey } from "@loft/client/queries/credentials";
import { useCredentials, usePolicies } from "@loft/client/queries/lists";
import { KeptInput } from "@loft/ui/KeptInput";
import { CopyButton } from "@loft/ui/parts";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";

import { usePlaceSettings } from "#/components/settings/place.tsx";
import { PublicKeyText } from "#/components/settings/CredentialDialog.tsx";

const PARTS = settingsParts({
  signedWith: { title: "Signed with", words: "commits key signature git" },
});

/** What each place can say of commits. What signs them is a key, and only a zone has some. */
export const COMMITS = settingsParts({
  commits: { title: "Agents' commits", words: "git signed signature verified key" },
  name: { title: "Name", words: "author user.name git" },
  email: { title: "Email", words: "author address email user.email git" },
});

/** The keys that can sign commits: those of a zone, and those that belong to one of these projects. */
const signersIn = (all: ReadonlyArray<Credential>, zoneId: ZoneId | undefined, line: ReadonlyArray<ProjectId>) =>
  all.filter(
    ({ kind, zones, projectId }) =>
      (kind === "ssh" || kind === "gpg") &&
      (projectId === undefined ? zoneId !== undefined && isIn(zones, zoneId) : line.includes(projectId)),
  );

interface PlaceProps {
  /** A project and those above it, whose own keys can sign there too. */
  readonly projectIds?: ReadonlyArray<ProjectId> | undefined;
}

const NO_PROJECTS: ReadonlyArray<ProjectId> = [];
const AS_THERE = "As set in the environment";

/** Whose the commits of agents are, and what signs them. */
export function CommitFields({ projectIds = NO_PROJECTS }: PlaceProps) {
  const { settings: value, inherited, zoneId, local, changed: onChange } = usePlaceSettings();
  const own = value.commits ?? {};
  const sayings = sayingsIn(usePolicies(), { zoneId: zoneId ?? null, projectIds: [] });
  const keys = signersIn(useCredentials(), zoneId, projectIds);
  const change = (next: { readonly [Name in keyof CommitSettings]?: string | undefined }) =>
    onChange(withSaid(value, { commits: withSaid(own, next) }));
  const shared = (name: keyof CommitSettings) =>
    fromOrReset(local.commits?.[name], inherited.commits.get(name)?.source, () =>
      unheard(change({ [name]: undefined })),
    );
  const said = (name: keyof CommitSettings) => own[name] ?? inherited.commits.get(name)?.value;
  const key = said("key") ?? NOT_SIGNED;
  const here = keys.find(({ ref }) => ref === key);
  const mayNot = here !== undefined && heardIn(keyChain(here.ref, COMMIT), sayings)?.word === "never";
  const isLost = key !== NOT_SIGNED && (here === undefined || mayNot);
  const field = (name: "name" | "email") => (
    <SettingsRow
      {...COMMITS[name]}
      {...shared(name)}
      control={
        <KeptInput
          name={COMMITS[name].title}
          className="w-56"
          aria-label={`${COMMITS[name].title} on commits`}
          type={name === "email" ? "email" : "text"}
          value={said(name) ?? ""}
          placeholder={AS_THERE}
          onTell={(entered) => change({ [name]: entered.trim() })}
        />
      }
    />
  );
  return (
    <SettingsSection {...COMMITS.commits}>
      {field("name")}
      {field("email")}
      {zoneId !== undefined && (
        <SettingsRow
          {...PARTS.signedWith}
          {...shared("key")}
          description={isLost ? `${key} can't be used to sign commits here, so they are unsigned.` : undefined}
          control={
            <Select
              aria-label="Signed with"
              value={key}
              options={[
                [NOT_SIGNED, "Not signed"],
                ...keys.map(({ ref }) => [ref, ref] as const),
                ...(key !== NOT_SIGNED && here === undefined ? [[key, key] as const] : []),
              ]}
              onChange={(chosen) => {
                // Where nothing above says otherwise, that is what holds anyway.
                const isUsual = chosen === NOT_SIGNED && inherited.commits.get("key") === undefined;
                unheard(change({ key: isUsual ? undefined : chosen }));
              }}
            />
          }
        />
      )}
      {here !== undefined && !mayNot && own.key !== undefined && <ToVerify credential={here} email={said("email")} />}
    </SettingsSection>
  );
}

/** What is left to do outside of Loft for a signature to be worth something. */
function ToVerify({
  credential: { ref, kind },
  email,
}: {
  readonly credential: Credential;
  readonly email: string | undefined;
}) {
  const { data } = usePublicKey(ref);
  const isGpg = kind === "gpg";
  const [type = "", key = ""] = data?.split(" ") ?? [];
  return (
    <>
      <SettingsRow
        id={null}
        title="For “Verified” on GitHub"
        description={
          isGpg
            ? `Add the public key there as a GPG key. ${email ?? "The email on the commits"} must belong to both the key and your GitHub account.`
            : `Add this there as a signing key. ${email ?? "The email on the commits"} must belong to your GitHub account.`
        }
        control={
          <>
            {isGpg && data !== undefined && <CopyButton text={data} label="Copy the public key" words="Copy" />}
            <a
              className="text-sm text-link hover:underline"
              href={UrlPath.make`https://github.com/settings/${isGpg ? "gpg" : "ssh"}/new`}
              target="_blank"
              rel="noreferrer"
            >
              Open GitHub
            </a>
          </>
        }
      >
        {!isGpg && (
          <div className="mt-2">
            <PublicKeyText credential={ref} />
          </div>
        )}
      </SettingsRow>
      {!isGpg && data !== undefined && email !== undefined && (
        <SettingsRow
          id={null}
          title="To check signatures on your computer"
          description="Add this line to Git's file of allowed signers."
          control={<CopyButton text={`${email} namespaces="git" ${type} ${key}`} label="Copy the line" words="Copy" />}
        />
      )}
    </>
  );
}
