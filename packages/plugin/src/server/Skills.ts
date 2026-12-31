import type { WriteSkill } from "@loft/domain/Skill";

import { Opening } from "../Opening.ts";

/**
 * Instructions for a task that people call by a link and agents take when it comes up, such as a review as the plugin's
 * tools make it. They are on where agents have the plugin, until a person says something else. The name of each begins
 * with the plugin's ID.
 */
export class Skills extends Opening<Skills, WriteSkill>()("@loft/plugin/server/Skills") {}
