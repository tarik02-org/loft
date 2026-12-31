# Apps and scripts

Other apps can use your Loft: read threads, start new ones and wait for the answer. Any app that supports MCP over HTTP can do it, and so can your own scripts.

## Connect an app

The address is that of your Loft with `/mcp` at the end:

```json
{
  "mcpServers": {
    "loft": { "type": "http", "url": "https://loft.example.com/mcp" }
  }
}
```

The app opens a page of Loft. Say there what it may reach, and choose **Allow**. Continue only if you've just started this yourself.

**If the app can't sign in this way**, create a token under **Settings → Sign-in → API tokens**, and add it:

```json
"headers": { "Authorization": "Bearer loft_…" }
```

You see the token only once. Anyone who has it can do what it allows, so keep it out of files you share.

## Limit what it can do

An access has a list of places, with a [level](permissions.md#levels) for each: **Standard** in one project, **Read only** in all others. It sees nothing outside that list. Where two places overlap, the nearer one counts.

You can change this later, and it applies immediately. **Turn off** blocks an access for a while, and **Remove…** ends it.

A token can also have access to **Everything**. Then it can do what you can, even answer requests and change settings.

**It can start threads, and projects inside those it may work in.** A new project is one of yours, below the one that the app named, and the app reaches it the same way. Both count towards **Wake-ups per hour** of the project that they were started in.

Loft can't ask you about a new project here, as no thread is waiting for the answer. If one of your [policies](permissions.md) wants you to be asked, the app can't start one. An agent in a thread there still can, and asks you.

What the app writes appears in the thread under its name. If the agent asks something, only you can answer, in Loft.

## If it doesn't connect

| The app says                       | The reason                                                                                   |
| ---------------------------------- | -------------------------------------------------------------------------------------------- |
| 401, not authorized                | the token is wrong, expired or removed                                                       |
| 403                                | it uses another address than the one in `LOFT_ORIGIN`                                        |
| 404, or a web page instead of JSON | `/mcp` is missing, or your [proxy](../server/https.md#behind-a-proxy) doesn't let it through |
| 503                                | you turned the access off                                                                    |
| fewer tools than expected          | its level doesn't allow it to write to threads                                               |

An app in somebody's cloud needs a public address. `localhost` only works for apps on the same machine.
