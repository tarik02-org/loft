import type { SkillSource } from "@loft/domain/Skill";
import { cn } from "@loft/ui/utils";
import { FolderGit2Icon, PlugIcon, PuzzleIcon, UserRoundPenIcon } from "lucide-react";

const ICONS = { Own: UserRoundPenIcon, BuiltIn: PuzzleIcon, Repository: FolderGit2Icon, Server: PlugIcon };

/** Where a skill is from, in a sign. */
export function SourceMark({ kind, className }: { readonly kind: SkillSource["_tag"]; readonly className?: string }) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden className={cn("size-4 shrink-0", className)} />;
}
