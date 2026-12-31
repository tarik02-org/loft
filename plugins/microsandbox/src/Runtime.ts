import * as Schema from "effect/Schema";

// `msb` and libkrunfw, which run the machines, of the version of microsandbox that `crates/microsandbox` has as its library.
// `pnpm protocol` writes this down for Cargo too, so the program compares what it gets with the same checksums.

const VERSION = "0.8.7";

/** What a server is, as its program says that of itself. */
export const Target = Schema.Literals(["linux-x86_64", "linux-aarch64", "windows-x86_64", "macos-aarch64"]);
export type Target = typeof Target.Type;
export const TARGETS = Target.literals;

export interface Runtime {
  readonly version: string;
  /** Of the archive of the release, by the system that it is for. */
  readonly sha256: Readonly<Record<Target, string>>;
}

export const RUNTIME: Runtime = {
  version: VERSION,
  sha256: {
    "linux-x86_64": "7a7b6914f58bc0806585b128ce99b26088b2572a42be87531ef4424281b42572",
    "linux-aarch64": "32df073f60645ba4be28b10beac30b47b6ea2d1511d42064efc9a49cdf7ead6d",
    "windows-x86_64": "a8504e2559896920c86908d69eb03c5ebb853cd7ea66cee9dbbec083b595752e",
    "macos-aarch64": "1956b5435c507b37953a03042d4ef9b82a9874a7016432a893552cd927f8a37f",
  },
};

/** The releases of microsandbox. Another address has the same below it. */
export const RELEASES = "https://github.com/superradcompany/microsandbox/releases/download";
/** What settings know another address by. */
export const RELEASES_OPTION = "microsandbox/releases";
export const inRelease = ({ version }: Pick<Runtime, "version">, target: Target): string =>
  `v${version}/microsandbox-${target.replace("macos", "darwin")}.tar.gz`;

/** What Loft gives it out as, below `/link/files`. */
export const fileOf = ({ version }: Pick<Runtime, "version">, target: Target): string =>
  `microsandbox-${version}-${target}.tar.gz`;
