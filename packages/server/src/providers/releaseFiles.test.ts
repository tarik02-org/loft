import { expect, it } from "vite-plus/test";

import { canBeProgram, filesFor, isNamedBy, patternOf, versionOf } from "./releaseFiles.ts";

const ROWER = [
  "rower-2.4.1-darwin-arm64.tar.gz",
  "rower-2.4.1-linux-arm64.tar.gz",
  "rower-2.4.1-linux-x64-musl.tar.gz",
  "rower-2.4.1-linux-x64.tar.gz",
  "rower-2.4.1-linux-x64.tar.gz.sha256",
  "rower-2.4.1-windows-x64.zip",
  "rower_2.4.1_amd64.deb",
];

it.each([
  ["linux-x64", "rower-{version}-linux-x64.tar.gz"],
  ["linux-x64-musl", "rower-{version}-linux-x64-musl.tar.gz"],
  ["linux-arm64", "rower-{version}-linux-arm64.tar.gz"],
  ["darwin-arm64", "rower-{version}-darwin-arm64.tar.gz"],
  // The one for the other processor would not run there.
  ["darwin-x64", null],
  [undefined, null],
])("finds the file for %s", (platform, wanted) => {
  const { files, fitting } = filesFor(ROWER, "v2.4.1", platform);
  expect(fitting).toBe(wanted);
  expect(files.map(({ name }) => name)).toEqual(ROWER.slice(0, 4));
});

it.each([
  [["glab_1.141.0_linux_386.tar.gz", "glab_1.141.0_linux_amd64.tar.gz", "glab_1.141.0_source.tar.gz"], "linux_amd64"],
  [["rower-x86_64-unknown-linux-gnu.tar.xz", "rower-x86_64-apple-darwin.tar.xz"], "unknown-linux-gnu"],
  [["rower-Linux-x86_64", "rower-Linux-aarch64", "rower-Darwin-x86_64"], "Linux-x86_64"],
  [["rower.gz", "rower.json"], "rower.gz"],
])("finds it among names as %s", (names, wanted) => {
  expect(filesFor(names, "v1.141.0", "linux-x64").fitting).toContain(wanted);
});

it("has the same file in the next release, whether its name has the version or not", () => {
  const pattern = patternOf("rower-2.4.1-linux-x64.tar.gz", "v2.4.1");
  expect(["rower-2.5.0-linux-x64.tar.gz", "rower-2.4.1-linux-x64.tar.gz"].filter(isNamedBy(pattern, "v2.5.0"))).toEqual(
    ["rower-2.5.0-linux-x64.tar.gz"],
  );
  expect(patternOf("rower-v2.4.1-linux", "v2.4.1")).toBe("rower-{version}-linux");
  expect(isNamedBy("rower-{version}-linux", "v3")("rower-v3-linux")).toBe(true);
  expect(patternOf("rower-linux-x64", "v2.4.1")).toBe("rower-linux-x64");
  expect(isNamedBy("rower-linux-x64", "v3")("rower-linux-x64")).toBe(true);
  expect([versionOf("v2.4.1"), versionOf("rower-2.4"), versionOf("nightly")]).toEqual(["2.4.1", "2.4", "nightly"]);
});

it.each(["rower.rpm", "rower.sig", "SHASUMS256.txt", "rower-win32-x64.zip", "rower.exe", "rower-src.tar.gz"])(
  "takes %s for no program",
  (name) => {
    expect(canBeProgram(name)).toBe(false);
  },
);
