import type { LevelId } from "@loft/domain/LevelId";
import { EyeIcon, HammerIcon, MessageCircleQuestionMarkIcon, StampIcon, UsersIcon, ZapIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

/** How far an agent goes, as a sign. All levels that a person has made share one. */
export const LEVEL_ICONS = {
  read: EyeIcon,
  ask: MessageCircleQuestionMarkIcon,
  colleague: UsersIcon,
  work: HammerIcon,
  full: ZapIcon,
  made: StampIcon,
} as const;
const hasOwn = (id: LevelId): id is Exclude<keyof typeof LEVEL_ICONS, "made"> => Object.hasOwn(LEVEL_ICONS, id);
export const signOf = (id: LevelId): keyof typeof LEVEL_ICONS => (hasOwn(id) ? id : "made");
export const levelIcon = (id: LevelId): LucideIcon => LEVEL_ICONS[signOf(id)];
