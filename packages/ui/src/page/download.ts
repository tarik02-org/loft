/** Has the browser save what is at an address, which is the app's own, by a name. */
export function download(url: string, name: string): void {
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
}

/** Safari reads what it saves only after it has asked the person, who may take their time. */
const READ_WITHIN = 60_000;

/** Has the browser save what the page has as a file. */
export function saveBytes(bytes: Blob, name: string): void {
  const url = URL.createObjectURL(bytes);
  download(url, name);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, READ_WITHIN);
}

/** The same with a text. */
export const saveText = (text: string, name: string, type: string): void => {
  saveBytes(new Blob([text], { type }), name);
};
