import { plainRef } from "@loft/domain/Credential";
import { isBroken } from "@loft/domain/Secret";
import type { Secret, SecretUse, SecretUser } from "@loft/domain/Secret";
import type { ThreadId } from "@loft/domain/Thread";
import { zonesInRow } from "@loft/domain/Zones";
import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { Tip } from "@loft/ui/Tip";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Iso from "@loft/utils/Iso";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { useTitleOf } from "@loft/client/queries/broughtThreads";
import { useProjects, useZones } from "@loft/client/queries/lists";
import { useTakeSecretBack } from "@loft/client/queries/credentials";
import { HiddenValue } from "#/components/settings/keychain/HiddenValue.tsx";
import { CodeNow } from "#/components/settings/keychain/LoginFields.tsx";
import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { usesByWhat } from "@loft/client/settings/secrets";

const day = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const minute = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const LINK =
  "text-foreground underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring rounded-sm";

const Part = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <div className="grid gap-1">
    <h4 className="font-medium text-foreground">{title}</h4>
    {children}
  </div>
);

const User = ({ user: { kind, name, place, problem } }: { readonly user: SecretUser }) => (
  <li className="flex min-w-0 flex-wrap gap-x-1.5">
    <span>{kind}</span>
    <SettingsLink section={place.page} row={place.row ?? undefined} className={cn(LINK, "min-w-0 wrap-anywhere")}>
      {name}
    </SettingsLink>
    {problem !== null && <span className="text-error-foreground wrap-anywhere">{problem}</span>}
  </li>
);

/** Each leads to where it is set up. */
export const UserList = ({
  users,
  className,
}: {
  readonly users: ReadonlyArray<SecretUser>;
  readonly className?: string;
}) => (
  <ul className={cn("grid gap-1", className)}>
    {users.map((user) => (
      <User key={`${user.kind} ${user.place.page} ${user.place.row ?? ""} ${user.name}`} user={user} />
    ))}
  </ul>
);

const Users = ({ title, users }: { readonly title: string; readonly users: ReadonlyArray<SecretUser> }) =>
  users.length > 0 && (
    <Part title={title}>
      <UserList users={users} />
    </Part>
  );

const ThreadLink = ({ threadId }: { readonly threadId: ThreadId }) => (
  <Link
    to="/threads/$threadId"
    params={{ threadId }}
    search={{ settings: undefined, row: undefined }}
    className={cn(LINK, "min-w-0 wrap-anywhere")}
  >
    {useTitleOf(threadId) ?? "a thread"}
  </Link>
);

/** The conversations that may use it without asking. */
function GivenTo({ secret }: { readonly secret: Secret }) {
  const { ref, givenTo } = secret;
  const isOfThread = secret.isOfThread === true;
  const takeBack = useTakeSecretBack();
  return (
    ref !== null &&
    givenTo !== undefined && (
      <Part title={isOfThread ? "Only for" : "Given to"}>
        <ul className="grid gap-1">
          {givenTo.map((threadId) => (
            <li key={threadId} className="flex min-w-0 items-center justify-between gap-3">
              <ThreadLink threadId={threadId} />
              {!isOfThread && (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={takeBack.isPending}
                  onClick={() => {
                    takeBack.mutate({ threadId, ref }, { failed: "Couldn't revoke the credential" });
                  }}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      </Part>
    )
  );
}

/** A line of the table below: when, where and how often. */
const LINE = "col-span-full grid grid-cols-subgrid";

function Use({ use, children }: { readonly use: SecretUse; readonly children: ReactNode }) {
  const now = useNow();
  const { first, last, count } = use;
  return (
    <li className={cn(LINE, "items-baseline")}>
      <Tip
        says={
          count === 1 ? minute.format(last) : `${count} times from ${minute.format(first)} to ${minute.format(last)}`
        }
      >
        <time dateTime={Iso.of(last)} className="whitespace-nowrap tabular-nums">
          {Elapsed.ago(last, now)}
        </time>
      </Tip>
      <span className="min-w-0 text-pretty wrap-anywhere">{children}</span>
      {count > 1 && <span className="text-end whitespace-nowrap tabular-nums">{count} times</span>}
    </li>
  );
}

const keyOf = ({ threadId, first }: SecretUse) => `${threadId ?? ""} ${first}`;

const Uses = ({ uses }: { readonly uses: ReadonlyArray<SecretUse> }) => (
  <ul className="grid grid-cols-[max-content_minmax(0,1fr)_max-content] gap-x-3 gap-y-2.5">
    {usesByWhat(uses).map(({ what, uses: alike }) => (
      <li key={what} className={cn(LINE, "gap-y-1")}>
        {alike.every(({ threadId }) => threadId === null) ? (
          <ul className={cn(LINE, "gap-y-1")}>
            {alike.map((use) => (
              <Use key={keyOf(use)} use={use}>
                {what}
              </Use>
            ))}
          </ul>
        ) : (
          <>
            <p className="col-span-full text-pretty wrap-anywhere">{what}</p>
            <ul className={cn(LINE, "gap-y-1")}>
              {alike.map((use) => (
                <Use key={keyOf(use)} use={use}>
                  {use.threadId === null ? "A deleted thread" : <ThreadLink threadId={use.threadId} />}
                </Use>
              ))}
            </ul>
          </>
        )}
      </li>
    ))}
  </ul>
);

const NOT_WRITTEN = "Loft doesn't record when this is used.";

/** What of it the person can have shown, in a word; nothing for what stays on the server, or is no credential. */
export const hiddenIn = ({ ref, kind, login }: Pick<Secret, "ref" | "kind" | "login">): string | undefined =>
  ref === null
    ? undefined
    : kind === "secret"
      ? "value"
      : kind === "login" && login?.hasNoPassword !== true
        ? "password"
        : undefined;

/** All that is known of a secret. */
export function SecretDetails({ secret }: { readonly secret: Secret }) {
  const known = useZones();
  const hidden = hiddenIn(secret);
  const username = secret.login?.username ?? "";
  const { users, uses, troubles, zones, createdAt, expiresAt, isRenewed } = secret;
  const project = useProjects().find(({ id }) => id === secret.projectId);
  const facts = [
    ...(project === undefined ? [] : [`Only in the project ${project.name}, and those inside it`]),
    ...(zones === null
      ? []
      : zonesInRow(zones, known).map((names) =>
          zones._tag === "Only" && zones.zoneIds.length > 0 ? `Zones: ${names}` : names,
        )),
    ...(isRenewed
      ? [`Loft renews it automatically${expiresAt === null ? "" : `, next around ${minute.format(expiresAt)}`}`]
      : expiresAt === null
        ? []
        : [`Expires ${minute.format(expiresAt)}`]),
    ...(createdAt === null ? [] : [`Added ${day.format(createdAt)}`]),
  ];
  return (
    <div className="grid gap-4 text-sm text-muted-foreground">
      {troubles.length > 0 && (
        <div className="grid gap-1.5">
          {troubles.map((trouble) => (
            <Note key={`${trouble.kind} ${trouble.text}`} tone={isBroken(trouble) ? "bad" : "warning"}>
              {trouble.text}
            </Note>
          ))}
        </div>
      )}
      {username !== "" && (
        <Part title="User name">
          <div className="flex min-w-0 items-start gap-1">
            <span className="min-w-0 flex-1 leading-6 wrap-anywhere">{username}</span>
            <CopyButton text={username} label="Copy the user name" size="icon-xs" />
          </div>
        </Part>
      )}
      {secret.ref !== null && hidden !== undefined && (
        <Part title={hidden === "password" ? "Password" : "Value"}>
          <HiddenValue hidden={{ ref: secret.ref, what: "value" }} called={`${hidden} of ${plainRef(secret.ref)}`} />
        </Part>
      )}
      {secret.ref !== null && secret.login?.hasCode === true && (
        <Part title="Code">
          <CodeNow credential={secret.ref} />
        </Part>
      )}
      {secret.login?.passkeyAt !== undefined && (
        <Part title="Passkey">
          <p>{`Since ${day.format(secret.login.passkeyAt)}`}</p>
        </Part>
      )}
      <GivenTo secret={secret} />
      <Users title="Where it is used" users={users.filter(({ needsIt }) => needsIt)} />
      <Users title="Where it is named" users={users.filter(({ needsIt }) => !needsIt)} />
      <Part title="Last uses">
        {uses === null ? <p>{NOT_WRITTEN}</p> : uses.length === 0 ? <p>None yet.</p> : <Uses uses={uses} />}
      </Part>
      {facts.length > 0 && <p>{facts.join(" · ")}</p>}
    </div>
  );
}
