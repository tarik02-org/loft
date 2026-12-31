/** Always as many, so that they do not tell how long the name is. */
const REST = "••••";
const SHOWN = 2;
/** A name before the sign, a place behind it, and its ending, where it has one. */
const ADDRESS = /^(?<name>[^@]+)@(?<place>[^@]+?)(?<ending>\.[^.@]+)?$/;

const begun = (text: string): string => {
  const signs = Array.from(text);
  return `${signs.slice(0, signs.length > SHOWN ? SHOWN : 1).join("")}${REST}`;
};

/**
 * The name of an account as it stands on a page that others may see too: `ta••••`, and `ta••••@ex••••.com`. Whose it is
 * can be told by it as long as one knows them all.
 */
export const maskedName = (name: string): string => {
  const { name: before, place, ending = "" } = ADDRESS.exec(name)?.groups ?? {};
  return before === undefined || place === undefined ? begun(name) : `${begun(before)}@${begun(place)}${ending}`;
};
