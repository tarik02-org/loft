import { spawn } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "vite-plus/test";

import { configure } from "./scripts.ts";

const run = (command: ReadonlyArray<string>, input: string) =>
  new Promise<{ readonly code: number | null; readonly stderr: string }>((resolve, reject) => {
    const [program = "sh", ...args] = command;
    const child = spawn(program, args, { stdio: ["pipe", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on("error", reject);
    child.on("close", (code) => {
      resolve({ code, stderr });
    });
    child.stdin.end(input);
  });

it("lets several sessions configure Antigravity at once without colliding on temporary files", async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "loft-antigravity-scripts-"));
  try {
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, index) => run(configure(folder, `session-${index}`), `Prompt ${index}\n`)),
    );
    expect(results).toEqual(results.map(() => ({ code: 0, stderr: "" })));

    const pluginDir = path.join(folder, "home/.gemini/config/plugins/loft");
    const files = await fs.readdir(pluginDir);
    expect(files.toSorted()).toEqual(["mcp_config.json", "plugin.json"]);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
});
