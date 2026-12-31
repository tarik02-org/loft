import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import type { PackageVersion } from "./GitHub.ts";
import * as ImageVersions from "./ImageVersions.ts";

let nextId = 1;
const version = (name: string, tags: ReadonlyArray<string>, created = "2026-01-01T00:00:00Z"): PackageVersion => ({
  id: nextId++,
  name,
  created_at: DateTime.makeUnsafe(created),
  metadata: { container: { tags } },
});

const names = (versions: ReadonlyArray<PackageVersion>) => versions.map((each) => each.name);

describe("ImageVersions", () => {
  const versions = [
    version("sha256:pr12", ["pr-12", "pr-12-abc123abc123"]),
    version("sha256:pr12-old", ["pr-12-def456def456"]),
    version("sha256:pr123", ["pr-123"]),
    version("sha256:pr12-released", ["pr-12-fed654fed654", "v1.0.0"]),
    version("sha256:pr7", ["pr-7"]),
    version("sha256:pr12-by-hand", ["pr-12", "pr-12-manual"]),
    version("sha256:child", []),
    version("sha256:release", ["v1.0.0", "latest"]),
  ];

  it("picks a pull request's previews, not another's whose number starts the same", () => {
    expect(names(ImageVersions.previews(versions, 12))).toEqual(["sha256:pr12", "sha256:pr12-old"]);
  });

  it("keeps the preview just pushed", () => {
    expect(names(ImageVersions.previews(versions, 12, "sha256:pr12"))).toEqual(["sha256:pr12-old"]);
  });

  it("picks the previews of pull requests not open", () => {
    expect(names(ImageVersions.closedPreviews(versions, [12]))).toEqual(["sha256:pr123", "sha256:pr7"]);
  });

  it("prunes all nightlies but the newest, in any order", () => {
    const nightlies = [
      version("sha256:n2", ["0.2.0-nightly.20260102.c0ffee1"], "2026-01-02T00:00:00Z"),
      version("sha256:n4", ["nightly", "0.2.0-nightly.20260104.c0ffee3"], "2026-01-04T00:00:00Z"),
      version("sha256:n1", ["0.1.0-nightly.20260101.c0ffee0"], "2026-01-01T00:00:00Z"),
      version("sha256:n3", ["0.2.0-nightly.20260103.c0ffee2"], "2026-01-03T00:00:00Z"),
      version("sha256:kept", ["0.1.0-nightly.20251231.c0ffeea", "0.1.0"], "2025-12-31T00:00:00Z"),
      version("sha256:nightlyish", ["nightlybuild"], "2025-12-30T00:00:00Z"),
      version("sha256:pinned", ["0.1.0-nightly.20251229.c0ffeeb", "nightly-pinned"], "2025-12-29T00:00:00Z"),
    ];
    expect(names(ImageVersions.staleNightlies(nightlies, 2))).toEqual(["sha256:n2", "sha256:n1"]);
    expect(names(ImageVersions.staleNightlies(nightlies, 10))).toEqual([]);
  });

  it("counts deployed among recent nightlies without deleting it when it ages out", () => {
    const nightlies = [
      version("sha256:next", ["nightly", "0.1.0-nightly.20260103.aaaaaaa"], "2026-01-03T00:00:00Z"),
      version("sha256:live", ["deployed", "0.1.0-nightly.20260102.bbbbbbb"], "2026-01-02T00:00:00Z"),
      version("sha256:old", ["0.1.0-nightly.20260101.ccccccc"]),
    ];
    expect(names(ImageVersions.staleNightlies(nightlies, 2))).toEqual(["sha256:old"]);
    expect(names(ImageVersions.staleNightlies(nightlies, 1))).toEqual(["sha256:old"]);
  });

  it("counts no candidate among the nightlies, and deletes one that became none once a day has passed", () => {
    const [good, failed] = ["0.2.0-nightly.20260102.c0ffee1", "0.2.0-nightly.20260103.c0ffee2"];
    const all = [
      version("sha256:good", [`candidate-${good}`, good], "2026-01-02T00:00:00Z"),
      version("sha256:failed", [`candidate-${failed}`], "2026-01-03T00:00:00Z"),
      version("sha256:deployed", [`candidate-${failed}`, "deployed"], "2026-01-03T00:00:00Z"),
      version("sha256:now", ["candidate-0.2.0-nightly.20260104.c0ffee3"], "2026-01-04T00:00:00Z"),
    ];
    expect(names(ImageVersions.staleNightlies(all, 0))).toEqual(["sha256:good"]);
    expect(ImageVersions.nightlyNames(all)).toEqual([good]);
    const before = DateTime.makeUnsafe("2026-01-03T12:00:00Z");
    expect(names(ImageVersions.failedCandidates(all, before))).toEqual(["sha256:failed"]);
  });

  it("takes only the untagged versions of an index's manifests", () => {
    expect(names(ImageVersions.childrenOf(versions, ["sha256:child", "sha256:release", "sha256:gone"]))).toEqual([
      "sha256:child",
    ]);
  });
});
