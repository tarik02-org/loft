import { CREDENTIAL_ICONS } from "@loft/plugin/kit/CredentialField";
import { plainRef } from "@loft/domain/Credential";
import type { Secret, SecretKind } from "@loft/domain/Secret";
import type { Project, ProjectId } from "@loft/domain/Project";
import { Button } from "@loft/ui/button";
import type { MenuAction } from "@loft/ui/ContextMenu";
import { FORM_WIDTH, ViewDialog } from "@loft/ui/dialogs";
import * as Elapsed from "@loft/utils/Elapsed";
import {
  AppWindowIcon,
  HeadingIcon,
  LockKeyholeIcon,
  SquareTerminalIcon,
  TerminalIcon,
  WebhookIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { SecretDetails } from "#/components/settings/keychain/SecretDetails.tsx";
import { SECRET_KIND, usersOf } from "@loft/client/settings/secrets";

export const SECRET_ICONS: Readonly<Record<SecretKind, LucideIcon>> = {
  ...CREDENTIAL_ICONS,
  headers: HeadingIcon,
  webhook: WebhookIcon,
  oauthClient: AppWindowIcon,
  apiToken: TerminalIcon,
  password: LockKeyholeIcon,
  variable: SquareTerminalIcon,
};

/** What it is, whose, who uses it and when that was, in a few words. */
export const summaryOf = (
  secret: Secret,
  now: number,
  projects: ReadonlyMap<ProjectId, Pick<Project, "name">>,
): string => {
  const { kind, uses, isOfThread, projectId, login } = secret;
  const project = projectId === undefined ? undefined : projects.get(projectId);
  const parts = [login?.passkeyAt === undefined ? [] : "a passkey", login?.hasCode === true ? "a code" : []].flat();
  const last = uses?.[0]?.last;
  return [
    `${SECRET_KIND[kind]}${parts.length === 0 ? "" : ` with ${parts.join(" and ")}`}`,
    isOfThread === true ? "Only for one thread" : [],
    project === undefined ? [] : `Project ${project.name}`,
    usersOf(secret) ?? [],
    ...(uses === null ? [] : [last === undefined ? "Never used" : `Last used ${Elapsed.ago(last, now)}`]),
  ]
    .flat()
    .join(" · ");
};

interface SecretDialogProps {
  readonly secret: Secret;
  readonly title: string;
  readonly actions: ReadonlyArray<MenuAction & { readonly isInDetails?: true }>;
  readonly onClose: () => void;
}

/** All that is known of a secret, and what can be done with it. */
export const SecretDialog = ({ secret, title, actions, onClose }: SecretDialogProps) => (
  <ViewDialog
    width={FORM_WIDTH}
    title={title}
    description={[
      SECRET_KIND[secret.kind],
      ...(title === secret.name ? [] : [plainRef(secret.name)]),
      secret.description,
    ]
      .filter(Boolean)
      .join(" · ")}
    closing="Close"
    actions={actions
      .filter(({ isInDetails }) => isInDetails !== true)
      .map(({ label, onSelect }) => (
        <Button key={label} variant="outline" onClick={onSelect}>
          {label}
        </Button>
      ))}
    onClose={onClose}
  >
    <SecretDetails secret={secret} />
  </ViewDialog>
);
