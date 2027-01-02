import * as UrlPath from "@loft/utils/UrlPath";

/**
 * What the files of a release are called: product, system and machine, in the words of `PROGRAMS` in the server.
 * GitHub lists them by name, so what people look for has to come before what Loft gets for itself.
 */
export const DESKTOP_MACOS = "loft-desktop-macos-arm64.zip";
/** `electron-builder.yml` calls it so. */
export const DESKTOP_WINDOWS = "loft-desktop-windows-x64-setup.exe";

/** The machine is in the words of `uname -m` here, as the command in `install.md` makes the name from that. */
export const SERVER_LINUX_X64 = "loft-server-linux-x86_64.tar.gz";
export const SERVER_LINUX_ARM64 = "loft-server-linux-aarch64.tar.gz";
export const SERVER_MACOS = "loft-server-macos-arm64.tar.gz";
export const SERVER_WINDOWS = "loft-server-windows-x64.zip";

/** With the version, as `bundle.json` leads to it: while a prerelease is renewed, both files of that are there. */
export const updateFile = (version: string): string => `loft-update-${version}.zip`;
export const DOCS = "loft-docs.tar.gz";
export const SUMS = "SHA256SUMS";

const DOWNLOADS: ReadonlyArray<readonly [string, string]> = [
  ["The desktop app for a Mac with Apple silicon", DESKTOP_MACOS],
  ["The desktop app for Windows on x64", DESKTOP_WINDOWS],
  ["A server on Linux with x64", SERVER_LINUX_X64],
  ["A server on Linux with arm64", SERVER_LINUX_ARM64],
  ["A server on a Mac with Apple silicon", SERVER_MACOS],
  ["A server on Windows with x64", SERVER_WINDOWS],
];

const BEGIN = "<!-- downloads -->";
const END = "<!-- /downloads -->";

/** What the notes of a release begin with. `page` is that of the repository. */
export const downloadsOf = (page: string, tag: string, { isSigned }: { readonly isSigned: boolean }): string => {
  const repository = UrlPath.raw(page);
  const install = UrlPath.make`${repository}/blob/master/docs/server/install.md`;
  const addressOf = (file: string) => UrlPath.make`${repository}/releases/download/${tag}/${file}`;
  // The instructions are for what is published from master, and want a signature.
  const how = isSigned
    ? `[How to install it](${install}), and [how to check the download](${install}#check-the-download) with \`${SUMS}\`. `
    : "";

  return [
    BEGIN,
    [
      "| What you want | File |",
      "| --- | --- |",
      ...DOWNLOADS.map(([what, file]) => `| ${what} | [${file}](${addressOf(file)}) |`),
    ].join("\n"),
    `${how}You don't need the other files: Loft gets \`bundle.json\` and \`${updateFile("*")}\` itself when it updates, ` +
      `and already contains Claude Agent (\`claude-*.loft\`) and the documentation (\`${DOCS}\`).`,
    END,
  ].join("\n\n");
};

/** The notes for somebody whose Loft gets the files itself. */
export const withoutDownloads = (notes: string): string => {
  const end = notes.startsWith(BEGIN) ? notes.indexOf(END) : -1;
  return end === -1 ? notes : notes.slice(end + END.length).trimStart();
};
