import { parseFileId } from "@loft/domain/FilePlace";
import type { MentionTarget } from "@loft/domain/Mention";
import { ProjectId } from "@loft/domain/Project";
import { parseSettingsId } from "@loft/domain/settingsLinks";
import { calledSkillOf } from "@loft/domain/Skill";
import { ThreadId } from "@loft/domain/Thread";
import { OpenMentionContext } from "@loft/ui/MentionChip";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useLayoutEffect, useRef } from "react";
import type { ReactNode } from "react";

import { knownNow } from "@loft/client/queries/together";
import { useShells } from "@loft/client/queries/terminals";
import type { Arrangement } from "#/dock/Arrangement.ts";
import {
  showFileOrFolder,
  showFiles,
  showOpenTerminal,
  showPluginTab,
  showTerminal,
  showThread,
} from "#/dock/opening.ts";
import { lookedOf } from "@loft/plugin/host/contributed";
import { mentionOf, usePlugins } from "#/plugins/plugins.ts";
import { projectWork, toRow, useOpenSettings, useOpenSettingsTarget } from "#/components/frame/SettingsLink.tsx";

interface Opener {
  readonly dock: Arrangement;
  readonly projectId: ProjectId;
}

/** Opens a thread; one of another project is shown there. */
export function useOpenThread({ dock, projectId }: Opener): (id: ThreadId) => void {
  const navigate = useNavigate();
  return (id) => {
    if (knownNow().threads.some((thread) => thread.id === id && thread.projectId === projectId)) {
      showThread(dock, id);
    } else {
      void navigate({ to: "/threads/$threadId", params: { threadId: id } });
    }
  };
}

function useOpenMention(opener: Opener): (target: MentionTarget) => void {
  const { dock, projectId } = opener;
  const shells = useShells(projectId);
  const { contributed } = usePlugins();
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const openSetting = useOpenSettingsTarget();
  const openThread = useOpenThread(opener);
  return (target) => {
    if (target.plugin !== undefined) {
      const mention = mentionOf(contributed, target);
      const address = mention?.tab(target.id, projectId);
      const page = mention?.addressOf?.(target.id);
      if (page !== undefined) {
        window.open(page, "_blank", "noreferrer");
      } else if (mention?.row !== undefined) {
        void navigate(toRow(target.plugin, target.id));
      } else if (address === undefined) {
        openSettings("plugins");
      } else {
        showPluginTab(dock, address);
      }
      return;
    }
    const { kind, id } = target;
    if (kind === "files") {
      if (id !== projectId) {
        void navigate({ to: "/projects/$projectId", params: { projectId: ProjectId.make(id) } });
      } else {
        showFiles(dock);
      }
    } else if (kind === "file") {
      const file = parseFileId(id);
      if (file !== undefined && file.projectId !== projectId) {
        void navigate({
          to: "/projects/$projectId",
          params: { projectId: file.projectId },
          search: { file: id.slice(file.projectId.length + 1) },
        });
      } else if (file !== undefined) {
        showFileOrFolder(dock, projectId, file);
      }
    } else if (kind === "thread") {
      openThread(ThreadId.make(id));
    } else if (kind === "project") {
      void navigate(projectWork(ProjectId.make(id)));
    } else if (kind === "equipment") {
      const { page = "general", row } = knownNow().equipment.find(({ ref }) => ref === id)?.place ?? {};
      const look = lookedOf(contributed, "equipment").find(({ plugin }) => plugin === page)?.thing;
      if (look?.tab !== undefined && row !== undefined && row !== null) {
        showPluginTab(dock, look.tab(row));
      } else {
        openSettings(page, row ?? undefined);
      }
    } else if (kind === "terminal") {
      const shell = shells?.find((terminal) => terminal.id === id);
      // That of a command of an agent is known by its tab alone.
      if (!showOpenTerminal(dock, id) && shell !== undefined) {
        showTerminal(dock, shell);
      }
    } else if (kind === "skill" && calledSkillOf(id).server !== null) {
      const row = calledSkillOf(id).server ?? undefined;
      openSettings("mcp", row);
    } else if (kind === "skill") {
      openSettings("skills", id);
    } else if (kind === "environment") {
      openSettings("environments", id);
    } else if (kind === "settings") {
      const setting = parseSettingsId(id);
      if (setting !== undefined) {
        openSetting(setting);
      }
    }
    // Words of a message open by themselves: `Citation.tsx`.
  };
}

/** Lets everything in a tab open what texts speak of. */
export function MentionOpening({ children, ...opener }: Opener & { readonly children: ReactNode }) {
  const open = useOpenMention(opener);
  // It is another one whenever any thread changes, and no text has to be drawn again for that.
  const latest = useRef(open);
  useLayoutEffect(() => {
    latest.current = open;
  });
  const openLatest = useCallback((target: MentionTarget) => {
    latest.current(target);
  }, []);
  return <OpenMentionContext value={openLatest}>{children}</OpenMentionContext>;
}
