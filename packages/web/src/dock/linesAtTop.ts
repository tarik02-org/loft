/** The first whole line that a tab of a file shows, asked for when somebody goes on with the file elsewhere. */
const lines = new Map<string, () => number>();

export const lineAtTop = (tabId: string): number => Math.ceil(lines.get(tabId)?.() ?? 1);
/** For as long as its lines are on the page. */
export const followLines = (tabId: string, atTop: () => number) => {
  lines.set(tabId, atTop);
  return () => {
    if (lines.get(tabId) === atTop) {
      lines.delete(tabId);
    }
  };
};
