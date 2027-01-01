# Notifications

Loft tells you when an agent needs you, when it failed, and when it's done, even while Loft is closed. The desktop app has to keep running, but its window can be closed. Turn this on in **Settings → Notifications**, on each device.

## What you're told

- **An agent needs you**: it can't continue without your answer, wants an approval or a credential, or a command waits for your input. Also when it reports a [problem](problems.md) of Loft that blocks it.
- **A turn failed**, and doesn't continue by itself.
- **A turn you started is done.** What automations and other agents started finishes silently.

You can turn off each of the three. For a project or a zone, use **Muted** in its settings.

For one thread and its subagents, choose **Mute** in the thread's menu. It stays muted until you choose **Unmute**.

For a break, choose **Mute for an hour**. A temporary mute and a raised wake-up limit end together, so if one is already on, the other shows when it will end. **Unmute** leaves the limit alone.

You aren't told about a thread that you're looking at. If you've just left it, the notification comes after two minutes. Once you've seen the thread on one device, the notification goes away on the others, at the latest with the next one.

A notification shows the title of the thread, also on a locked screen. If you don't want that, turn off **Thread title**.

## On an iPhone or iPad

Notifications only work from the home screen: tap **Share**, then **Add to Home Screen**, and open Loft from there.

## In a chat, or through ntfy

Under **Channel setup** in **Everywhere**, you can also be told

- by your [Slack or Telegram bot](chats.md), in your direct chat with it,
- through [ntfy](https://ntfy.sh), on its servers or your own. Anyone who knows the name of an unprotected topic can read it.

Turn on a channel for everything or only when an agent needs you. Then use **Active channels** to choose which ones to use everywhere, in a zone or in a project's **General** settings. You can also save a choice in a preset.

- **All channels** includes channels you turn on later. A list of names replaces the whole list from above. **Reset** goes back to the choice from above.
- **No channels** leaves notifications on your devices alone.
- Notifications without a thread, such as a server running out of space, use **Everywhere**.

## If nothing arrives

- **Loft needs HTTPS**, except on `localhost`.
- **The browser may block it.** Allow notifications for the address of your Loft in the browser's settings, and also in the system's.
- **On a Mac**, the desktop app may be blocked too, as Apple hasn't signed it. **Settings → Notifications** says so.

In a browser, notifications go through the push service of its maker. They are encrypted, so the maker can't read them. Slack, Telegram and ntfy can read the title of the thread.
