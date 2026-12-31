import { NO_CONNECTIONS, useConnections } from "@loft/client/queries/connections";
import type { Secret } from "@loft/domain/Secret";
import type { MenuAction } from "@loft/ui/ContextMenu";
import {
  CopyIcon,
  EyeIcon,
  FolderInputIcon,
  KeyRoundIcon,
  LogInIcon,
  PencilIcon,
  PinIcon,
  SquareArrowOutUpRightIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { appOf } from "#/components/settings/keychain/KeychainDialog.tsx";
import type { Asking } from "#/components/settings/keychain/KeychainDialog.tsx";
import { hiddenIn } from "#/components/settings/keychain/SecretDetails.tsx";

type SecretAction = MenuAction & {
  readonly icon: LucideIcon;
  /** Whether it can be done where all of the secret is shown, too. */
  readonly isInDetails?: true;
};

/** The pages where other secrets are changed, by what they are called. */
const PLACES: Readonly<Record<string, string>> = {
  apis: "Providers",
  automations: "Automations",
  events: "Automations",
  security: "Sign-in",
};

/** What can be done with each secret, by what it is and where it is kept. `ask` opens the dialog for it. */
export function useSecretActions(ask: (asking: Asking) => void) {
  const { services, connections, apps } = useConnections().data ?? NO_CONNECTIONS;
  const openSettings = useOpenSettings();

  /** What renews one that somebody signed in for; nothing for any other. */
  const signInAgain = ({ ref, kind, users }: Secret): SecretAction | undefined => {
    const connection = connections.find((one) => one.ref === ref);
    const service = services.find(({ id }) => id === connection?.service);
    if (connection !== undefined && service !== undefined) {
      return {
        label: "Sign in again",
        icon: LogInIcon,
        onSelect: () => {
          ask({ _tag: "SignIn", connection, service });
        },
      };
    }
    // What a sign-in to an MCP server gave is renewed where the server is.
    const server = kind === "oauth" ? users.find(({ place }) => place.page === "mcp") : undefined;
    return server === undefined
      ? undefined
      : {
          label: "Sign in under MCP servers",
          icon: LogInIcon,
          onSelect: () => {
            openSettings("mcp", server.name);
          },
        };
  };
  /** The first is what people mostly want to do with it. */
  const actionsOf = (secret: Secret): ReadonlyArray<SecretAction> => {
    const { ref, kind, place, keptIn, isOfThread = false } = secret;
    const app = appOf(secret, apps);
    if (app !== undefined) {
      return [
        {
          label: "Change",
          icon: PencilIcon,
          onSelect: () => {
            ask({ _tag: "App", app });
          },
        },
      ];
    }
    const called = hiddenIn(secret);
    const takingOut =
      ref === null || called === undefined
        ? []
        : (
            [
              ["Show", EyeIcon],
              ["Copy", CopyIcon],
            ] as const
          ).map(([wish, icon]) => ({
            label: `${wish} the ${called}`,
            icon,
            isInDetails: true as const,
            onSelect: () => {
              ask({ _tag: "TakeOut", wish, credential: ref, called });
            },
          }));
    const publicKey =
      ref !== null && (kind === "ssh" || kind === "age" || kind === "gpg")
        ? [
            {
              label: "Public key",
              icon: KeyRoundIcon,
              onSelect: () => {
                ask({ _tag: "PublicKey", credential: ref, kind });
              },
            },
          ]
        : [];
    if (ref === null || keptIn !== undefined) {
      return place === null
        ? []
        : [
            {
              label: `Change it in ${keptIn ?? PLACES[place.page] ?? place.page}`,
              icon: SquareArrowOutUpRightIcon,
              onSelect: () => {
                openSettings(place.page, place.row ?? undefined);
              },
            },
            ...takingOut,
            ...publicKey,
          ];
    }
    const again = signInAgain(secret);
    return [
      isOfThread
        ? {
            label: "Keep for good",
            icon: PinIcon,
            onSelect: () => {
              ask({ _tag: "Keep", credential: ref });
            },
          }
        : {
            label: "Change",
            icon: PencilIcon,
            onSelect: () => {
              ask({ _tag: "Change", secret: { ...secret, ref } });
            },
          },
      ...(isOfThread
        ? []
        : [
            {
              label: "Move…",
              icon: FolderInputIcon,
              onSelect: () => {
                ask({ _tag: "Keep", credential: ref });
              },
            },
          ]),
      ...(again === undefined ? [] : [again]),
      ...takingOut,
      ...publicKey,
    ];
  };
  return { actionsOf, signInAgain };
}
