import {
  BanIcon,
  BookOpenTextIcon,
  BotIcon,
  BrainIcon,
  CircleDotIcon,
  CodeXmlIcon,
  EyeIcon,
  GitPullRequestArrowIcon,
  GlobeIcon,
  HammerIcon,
  MessagesSquareIcon,
  PencilIcon,
  PlugIcon,
  SquarePenIcon,
  TerminalIcon,
  WrenchIcon,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { cn } from "#/base/utils.ts";

const ICONS = {
  terminal: TerminalIcon,
  code: CodeXmlIcon,
  eye: EyeIcon,
  "square-pen": SquarePenIcon,
  plug: PlugIcon,
  globe: GlobeIcon,
  "git-pull-request": GitPullRequestArrowIcon,
  "circle-dot": CircleDotIcon,
  book: BookOpenTextIcon,
  brain: BrainIcon,
  wrench: WrenchIcon,
  hammer: HammerIcon,
  messages: MessagesSquareIcon,
  bot: BotIcon,
  pencil: PencilIcon,
  ban: BanIcon,
} as const satisfies Readonly<Record<string, LucideIcon>>;

type RowIconName = keyof typeof ICONS;

export function RowIcon({
  name,
  failed = false,
  highlighted = false,
}: {
  readonly name: RowIconName;
  readonly failed?: boolean;
  readonly highlighted?: boolean;
}) {
  const Icon = ICONS[name];
  return (
    <span
      className={cn(
        "flex size-4 items-center justify-center",
        failed ? "text-tool-error-icon/40" : highlighted ? "text-foreground" : "text-icon-muted",
      )}
      {...(failed ? { role: "img", "aria-label": name === "ban" ? "Refused" : "Tool call failed" } : {})}
    >
      <Icon className={cn("block size-4 shrink-0 stroke-2", !highlighted && "opacity-70 light:brightness-60")} />
    </span>
  );
}
