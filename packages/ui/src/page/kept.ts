/** A value that outlives what shows it, for components that do not draw it: writing it draws nothing again. */
export interface Kept<Value> {
  readonly read: () => Value;
  readonly write: (value: Value) => void;
}

/** One that lives as long as what shows it: for dialogs, which begin anew each time. */
export function keptHere<Value>(): Kept<Value | undefined> {
  let last: Value | undefined;
  return {
    read: () => last,
    write: (value) => {
      last = value;
    },
  };
}

/** Names that are on, such as those of what is open or folded. */
export interface Toggles {
  readonly has: (name: string) => boolean;
  readonly toggle: (name: string) => void;
}

/** Those of a part of something, whose names stay apart from others there. */
export const within = ({ has, toggle }: Toggles, part: string): Toggles => ({
  has: (name) => has(`${part}:${name}`),
  toggle: (name) => {
    toggle(`${part}:${name}`);
  },
});
