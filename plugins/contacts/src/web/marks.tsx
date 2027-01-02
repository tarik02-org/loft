import { PersonMark } from "@loft/ui/parts";
import type { ComponentType } from "react";

export { PersonMark };

type Mark = ComponentType<{ readonly className?: string }>;

const marks = new Map<string, Mark>();
/** The same as a component of its own, for who draws it by themselves. It is one for a name, so nothing is drawn anew. */
export function markOf(name: string, isBot: boolean): Mark {
  const key = `${isBot} ${name}`;
  const known = marks.get(key);
  if (known !== undefined) {
    return known;
  }
  const made: Mark = ({ className }) => (
    <PersonMark name={name} isBot={isBot} {...(className === undefined ? {} : { className })} />
  );
  marks.set(key, made);
  return made;
}
