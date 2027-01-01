"""Refresh GitHub release checksums on a Renovate branch."""

import json
import re
import tomllib
from pathlib import Path
from urllib.request import urlopen


def refresh(path, repository, tag, pattern, asset):
    file = Path(path)
    source = file.read_text()
    version = re.search(r'const VERSION = "(\d+\.\d+\.\d+)"', source)[1]
    url = f"https://api.github.com/repos/{repository}/releases/tags/{tag}{version}"
    with urlopen(url) as response:
        digests = {item["name"]: item["digest"] for item in json.load(response)["assets"]}

    def replace(match):
        digest = digests[asset(match[1], version)]
        if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
            raise ValueError(digest)
        return match[0].replace(match[2], digest.removeprefix("sha256:"))

    result, count = re.subn(pattern + r'"([0-9a-f]{64})"', replace, source)
    if not count or count != len(re.findall(r'"[0-9a-f]{64}"', source)):
        raise ValueError(f"Unmatched checksums in {file}")
    file.write_text(result)
    return version


if __name__ == "__main__":
    import sys

    changed = sys.argv[1:]
    runtime = "plugins/microsandbox/src/Runtime.ts"
    opencode = "plugins/opencode/src/server/builds.ts"
    bitwarden = "plugins/bitwarden/src/server/Program.ts"
    if runtime in changed or "crates/microsandbox/Cargo.toml" in changed:
        version = refresh(
            runtime, "superradcompany/microsandbox", "v", r'"([\w-]+)": ',
            lambda target, _: f"microsandbox-{target.replace('macos', 'darwin')}.tar.gz",
        )
        folder = Path("crates/microsandbox")
        deps = tomllib.loads((folder / "Cargo.toml").read_text())["dependencies"]
        for name in ("microsandbox", "microsandbox-image", "microsandbox-protocol"):
            pin = deps[name] if isinstance(deps[name], str) else deps[name]["version"]
            if pin != f"={version}":
                raise ValueError(f"Expected {name} ={version}, got {pin}")
        old = json.loads((folder / "runtime.json").read_text())["version"]
        notices = folder / "about.hbs"
        notices.write_text(notices.read_text().replace(old, version))

    if opencode in changed:
        refresh(opencode, "anomalyco/opencode", "v", r'"(opencode-[^"]+)",\s+', lambda name, _: name)

    if bitwarden in changed:
        refresh(
            bitwarden, "bitwarden/clients", "cli-v", r'name: "([\w-]+)", sha256: ',
            lambda name, version: f"bw-oss-{name}-{version}.zip",
        )
