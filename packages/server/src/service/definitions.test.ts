import { describe, expect, it } from "vite-plus/test";

import { agentOf } from "./launchd.ts";
import { unitOf } from "./systemd.ts";
import { sidIn, taskOf } from "./taskScheduler.ts";

describe("what the system is to start", () => {
  it("has a folder with any letters in it, for systemd", () => {
    const unit = unitOf({ root: "/home/kim/50% $HOME", program: '/home/kim/50% $HOME/a "b"/loft' });
    expect(unit).toContain('ExecStart=/usr/bin/env "/home/kim/50%% $$HOME/a \\"b\\"/loft" service run');
    expect(unit).toContain('Environment="LOFT_SERVICE_DIR=/home/kim/50%% $HOME"');
  });

  it("has one for launchd", () => {
    const agent = agentOf("loft.server", { root: "/Users/kim/R&D <1>", program: "/Users/kim/R&D <1>/bin/loft" });
    expect(agent).toContain("<string>/Users/kim/R&amp;D &lt;1&gt;/bin/loft</string>");
  });

  it("knows a user of Windows by the number, whatever the name is", () => {
    // As it is told where the terminal does not take the letters of a name.
    expect(sidIn('"pc\\\ufffd\ufffd S-1-5","S-1-5-21-1004336348-1177238915-682003330-1001"\r\n')).toBe(
      "S-1-5-21-1004336348-1177238915-682003330-1001",
    );
    expect(sidIn("ERROR: Access is denied.")).toBeUndefined();
  });

  it("has one for the tasks of Windows, without a window", () => {
    const task = taskOf("PC\\kim", {
      root: "C:\\Users\\Kim & B\\Loft Server",
      program: "C:\\Users\\Kim & B\\Loft Server\\bin\\loft.exe",
    });
    expect(task).toContain(
      "--headless cmd.exe /d /s /c &quot;set &quot;LOFT_SERVICE_DIR=C:\\Users\\Kim &amp; B\\Loft Server&quot;&amp;&amp; &quot;C:\\Users\\Kim &amp; B\\Loft Server\\bin\\loft.exe&quot; service run&quot;",
    );
    expect(task).toContain("<UserId>PC\\kim</UserId>");
  });
});
