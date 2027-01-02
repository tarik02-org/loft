const { app, safeStorage, systemPreferences, Notification, BrowserWindow } = require("electron");
const fs = require("fs");
const out = process.env.PROBE_OUT, blob = process.env.PROBE_BLOB;
const say = (o) => fs.appendFileSync(out, JSON.stringify(o) + "\n");
app.setPath("userData", process.env.PROBE_DATA);
app.whenReady().then(async () => {
  say({ version: app.getVersion(), exec: process.execPath, mic: systemPreferences.getMediaAccessStatus("microphone"), inApps: app.isInApplicationsFolder() });
  new BrowserWindow({ width: 300, height: 200 });
  const n = new Notification({ title: "probe", body: "x" });
  n.on("show", () => say({ notification: "shown" }));
  n.on("failed", (_e, why) => say({ notification: "failed", why }));
  n.show();
  await new Promise((r) => setTimeout(r, 3000));
  if (process.env.PROBE_KEYCHAIN) {
    say({ keychain: "asking" });
    try {
      if (fs.existsSync(blob)) say({ decrypted: safeStorage.decryptString(fs.readFileSync(blob)) });
      else { fs.writeFileSync(blob, safeStorage.encryptString("kept")); say({ encrypted: true }); }
    } catch (e) { say({ keychainError: String(e) }); }
  }
  app.exit(0);
});
