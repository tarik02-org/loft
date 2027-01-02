import { useThread } from "@loft/client/queries/broughtThreads";
import type { PluginId } from "@loft/domain/Plugin";
import { settingsTitle } from "@loft/domain/settingsPages";
import { Mentions } from "@loft/plugin/web/Mentions";
import type { MentionLook } from "@loft/plugin/web/Mentions";
import { MENTION_ICONS, OpenMentionContext } from "@loft/ui/MentionChip";
import type { KnownPage, RenderLink } from "@loft/ui/TextLink";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { AppWindowIcon } from "lucide-react";
import { useContext } from "react";
import type { ReactNode } from "react";
import { unheard } from "@loft/utils/answering";

import { toRow, toSettings } from "#/components/frame/SettingsLink.tsx";
import { isOfSettings, ownPath, pluginRowAt, settingsOfPath, threadOfPath } from "#/components/links/ownPage.ts";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import { addedTo } from "@loft/plugin/host/contributed";
import { TabsArePagesContext } from "#/components/plugins/tabPages.ts";
import { rowMentionOf, tabOf, usePlugins } from "#/plugins/plugins.ts";

// Links in texts that open in the app: those to this Loft itself, and those to what a plugin knows by its address.

type Draw = (page: KnownPage | undefined) => ReactNode;
interface LinkProps {
  readonly address: string;
  readonly children: Draw;
}

function OwnPage({ path, children }: { readonly path: string; readonly children: Draw }) {
  const router = useRouter();
  const threadId = threadOfPath(path);
  const { thread } = useThread(threadId);
  const setting = settingsOfPath(path);
  const isSetting = isOfSettings(path);
  const Icon = isSetting ? MENTION_ICONS.settings : threadId !== undefined ? MENTION_ICONS.thread : AppWindowIcon;
  const name = isSetting ? setting && settingsTitle(setting) : thread?.title;
  return children({
    icon: <Icon className="text-icon-muted" />,
    name,
    title: name,
    open: () => {
      if (!isSetting) {
        router.history.push(path);
        return;
      }
      const none = toSettings(undefined);
      const said = Object.fromEntries(
        Object.entries(router.options.parseSearch(new URL(path, "http://loft").search)).filter(([key]) =>
          Object.hasOwn(none, key),
        ),
      );
      unheard(router.navigate({ to: ".", search: (now) => ({ ...now, ...none, ...said }) }));
    },
  });
}

function OwnRow({
  plugin,
  mention: { Label },
  id,
  address,
  children,
}: LinkProps & { readonly plugin: PluginId; readonly mention: MentionLook; readonly id: string }) {
  const navigate = useNavigate();
  return (
    <PluginBoundary plugin={plugin} instead={children(undefined)}>
      <Label id={id} written={address}>
        {({ title, icon }) =>
          children({
            icon,
            name: title,
            title,
            open: () => {
              unheard(navigate(toRow(plugin, id)));
            },
          })
        }
      </Label>
    </PluginBoundary>
  );
}

interface Knowing {
  readonly plugin: PluginId;
  readonly mention: MentionLook;
  readonly Page: NonNullable<MentionLook["Page"]>;
}

/** Asks one after the other. Their components may use hooks, and so each has one of its own around the next. */
function PageOfPlugin({
  among: [first, ...others],
  address,
  children,
}: LinkProps & { readonly among: ReadonlyArray<Knowing> }) {
  const openMention = useContext(OpenMentionContext);
  const areTabsPages = useContext(TabsArePagesContext);
  const { contributed } = usePlugins();
  // Where there are no tabs, as in the settings, nothing could show it.
  if (first === undefined || openMention === undefined) {
    return children(undefined);
  }
  const { plugin, mention, Page } = first;
  const { kind, Label, addressOf, tab: tabFor } = mention;
  const canBeShown = (id: string) => {
    const tab = areTabsPages ? tabFor(id, undefined) : undefined;
    return !areTabsPages || (tab !== undefined && tabOf(contributed, tab)?.page !== undefined);
  };
  return (
    <PluginBoundary plugin={plugin} instead={children(undefined)}>
      <Page address={address}>
        {(page) =>
          page === undefined ? (
            <PageOfPlugin among={others} address={address}>
              {children}
            </PageOfPlugin>
          ) : (
            <Label id={page.id} written={page.name}>
              {({ title, icon }) =>
                children({
                  icon,
                  name: page.name,
                  isId: page.isId,
                  title: page.about === undefined ? title : `${title}\n${page.about}`,
                  open:
                    addressOf === undefined && canBeShown(page.id)
                      ? () => {
                          page.onOpen?.();
                          openMention({ plugin, kind, id: page.id });
                        }
                      : undefined,
                })
              }
            </Label>
          )
        }
      </Page>
    </PluginBoundary>
  );
}

function LinkOf({ address, children }: LinkProps) {
  const { contributed } = usePlugins();
  if (!/^https?:\/\//i.test(address)) {
    return children(undefined);
  }
  const path = ownPath(address, window.location.origin);
  if (path !== undefined) {
    return <OwnPage path={path}>{children}</OwnPage>;
  }
  const row = pluginRowAt(address);
  const ofRow = row?.origin === window.location.origin ? rowMentionOf(contributed, row.plugin) : undefined;
  if (row !== undefined && ofRow !== undefined) {
    return (
      <OwnRow plugin={ofRow.plugin} mention={ofRow.thing} id={row.id} address={address}>
        {children}
      </OwnRow>
    );
  }
  const among = addedTo(contributed, Mentions).flatMap(({ plugin, thing: mention }) =>
    mention.Page === undefined ? [] : [{ plugin, mention, Page: mention.Page }],
  );
  return (
    <PageOfPlugin among={among} address={address}>
      {children}
    </PageOfPlugin>
  );
}

export const renderLink: RenderLink = (address, draw) => <LinkOf address={address}>{draw}</LinkOf>;
