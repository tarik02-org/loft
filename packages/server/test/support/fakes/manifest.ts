/** The `SKILL.md` of a skill. */
export const manifest = (name: string, more = "") =>
  `---\nname: ${name}\ndescription: Does ${name}.\n---\n\nHow to do ${name}.\n${more}`;
