# Projects

A project keeps related work together: threads, files, tabs, environments and settings. In the sidebar it is one row, and you find its threads [inside it](workspace.md#the-threads-of-a-project).

On **Projects**, search by project or thread name, or filter by status or zone. To act on several projects, click the circle over a folder, hold a row on a phone, or press Space on a row. Then choose the others. **Select all** takes only the visible rows.

## Create a project

Choose **New project** on **Projects**, or **New project in it…** in a project's menu. Choose the parent below the title, or **No other project** for one at the top.

- **To start with a thread**, write your first message and send it. Without a name of its own, the project follows the thread’s title. While that thread is alone, look for it in the sidebar. Give the project a name to list it on **Projects** and choose it as a parent right away.
- **To start without a thread**, type a name in place of **New project** and choose **Create empty**. Its settings open so you can set instructions, folders and equipment first.

**New thread in it** shares the project's files instead. A thread you start with **New** has its own files. Use **In …** under the message to choose a parent or type a new name. Begin another thread beside it and the two are a project.

**A project can be inside another one.** It then gets its parent's instructions, equipment and other settings, and sees what is remembered there. It doesn't get its files, threads or terminals.

**To move one into another**, drag it onto that in the sidebar, or choose **Move into a project…** in its menu. A thread that is alone moves the same way, and keeps its own files. It goes with everything inside. Before you confirm, Loft shows changes to instructions, equipment, rights and zone. It also shows which projects gain or lose access to one another’s threads by default. Other permissions still apply.

**Make a project** in a thread's menu turns one of several threads into a project inside the current one. It gets its own row and a copy of the files. You can give it its own instructions, equipment and settings. The thread keeps its history, link and place in a chat. Its subagents, events and automations come along. If the agent or any subagent is working, it pauses after its current step and resumes in the new project. You can't undo this.

## Settings and instructions

Choose **Project settings** under the folder before the first tab, or in the project's menu. On a phone, tap the thread title first. The settings open over your tabs. Search them, or choose a page:

- **General**: name, zone, where the project belongs, projects inside it and when threads settle.
- **Where it works**: environments, folders, repositories and [credentials](keychain.md#for-one-project).
- **Agents**: instructions, models and equipment.
- **Plugins**: which tools and instructions agents get. To stop a plugin itself, choose **Settings → All plugins → Everywhere**.
- **Thread view**, **Panels** and **Glance**: what threads show, where tabs open and what you see beside a thread.
- **Permissions**: permission level, rules, the [Approver](permissions.md#be-asked-less) and its instructions.
- **Work**: threads, events and what plugins add, such as automations and memory.

The settings count for the project and all projects inside it. Its name, folders and environments are its own.

Settings come from the widest place to the narrowest: everywhere, the zone, each parent, the project, the thread. The narrowest one wins. **Instructions** for agents add up instead. Each value says where it comes from.

To share settings, open **Settings → General**. Choose **Everywhere** or the zone name at the top, then **New preset…**. Name the preset and choose zones, projects or **Everywhere**. It also applies to the projects inside those you choose.

Choose a preset at the top to edit it on the usual settings pages. Changes are saved as you go. **Edit…** changes the name, mode, priority and where it applies. **Reset** leaves a setting out of the preset.

Choose **Changed** to see just what you set in a preset, zone or project. You can search those settings too.

- **Default** fills in what the chosen zone or project leaves out.
- **Enforced** locks the settings in the preset, even in projects inside that place. Choose the name beside the lock to open that preset. Remove the place or switch to **Default** to get your own settings back.

Higher priority wins between defaults at the same place, and between enforced presets wherever they apply. Choose different numbers if the order matters.

**Agents can suggest settings.** Ask for one, such as "stop settling my threads so soon". The agent gives you a link that opens the setting over the thread, or shows a card with the value now and the new one. On the card you choose where it counts, then **Change** or **Decline**. Nothing changes without you, on any permission level. **Undo** in the thread takes it back. Permissions, sign-in, credentials and plugins are never on a card: for those you get only the link.

## Folders

Choose which folders a project works in, under the message, in **Files** or in **Project settings → Where it works**. A project can have several, on several environments.

- Commands start in the **default folder**, and [Changes](code.md#changes) shows what is different in each checkout.
- Agents may add a folder for their work, but don't remove yours.
- In a sandbox, choose a folder that [its template keeps](environments.md#sandboxes). If you choose another one, Loft says so, and agents are told as well.
- A folder isn't a limit. What an agent may touch is up to [permissions](permissions.md).

## Zones

A zone is a boundary, for example between work and home. A thread only reaches what is in its own zone: projects, environments, accounts, credentials and memories of another zone don't exist for it.

- **Every project is in one zone**, together with all projects inside it. New ones go to the zone you're looking at, or to the default zone if you're looking at all of them.
- **Credentials, environments, models and the like** can be in all zones, in all except some, or only in those you select.
- **Only you move something to another zone.** Agents can't.

With several zones, the name at the top of the sidebar shows one of them, or all. That only changes what you see. A dot there means that a thread waits for you in a zone you aren't looking at.

Manage zones in **Settings → Zones**.

## Snooze and settle

|            | What happens                                  | It comes back                                                    |
| ---------- | --------------------------------------------- | ---------------------------------------------------------------- |
| **Snooze** | hidden until a time you choose                | at that time, or earlier with a message, a question or a failure |
| **Settle** | you're done with it; it moves out of the list | with a message or an answer, or when you reopen it               |

Neither stops an agent, but settling cancels a planned **Resume at reset**.

**Settle** stops background commands, including servers left running by subagents. **Undo** won’t restart them. Unused [sandboxes go to sleep](../server/sandboxes.md#when-sandboxes-sleep).

**A settled project is left in peace.** Until it's back:

- **What happens outside wakes nobody.** Loft no longer asks about pull requests, issues and events that its agents wait for.
- **What is planned is paused:** automations and the reminders of agents. When you settle such a project from the list, the message with **Undo** says how many.

**You can look into it, and it stays settled.** Reading wakes nobody. A line above the message field says that it's settled and what is paused, and **Reopen** there ends that.

It also comes back with a message from you, a chat or another agent, an answer, or the end of a command that its agent started. Once it's back, all of that continues by itself. If something was missed, the agent is told once, at once or together with your message, and decides what is still worth doing. If nothing was, it isn't woken. A [settled thread](threads.md#settle-a-thread) is left in peace the same way.

A project also settles by itself:

- **When its work is done:** once all its pull requests are merged or closed, and nothing else happens there for an hour. To change the wait, choose **Custom…** and enter minutes, hours or days. You can also choose **At once** or **Never**.
- **After 7 days** without anything new. A project that never had a thread or another project in it stays, and so does one with an automation that is on: it only settles when you settle it.

Change both in **Settings → General**, for a zone, or for one project. They also count for its threads and for all projects inside it.

**While it waits to settle,** a project whose work is done is dimmed and below the others, with a line such as "#1438 merged · settles in 40m". On a phone, the pull request stands at the end of that line, and the words are only "settles in 40m". You can still use it like any other. **Settle** doesn't wait, and **Keep open** ends it for this time, as does writing there. **Settled** then says why it went.

**Rows don't move under your hand.** A project goes down or leaves the list only while your pointer isn't over the list and you aren't in that project. On a phone, that happens when you come back to the list. A project inside another one goes down there, and what it is in settles only after it. A pinned one stays as it is.

**To keep one project in the list**, choose **Do not settle** in its menu. It then only settles when you settle it, and stays where it is in the list, unlike a pinned one. The check stays until you take it off, also after you've settled the project yourself. It's for this project alone: its threads and projects inside it still settle. A project that contains one with the check stays in sight with it.

Only pull requests that the project worked on count: an agent opened one, worked on its branch, or you linked it. One that an agent only mentions, reads or waits for doesn't.

**What keeps a project open** although its pull requests are done. Its row says so, such as "#1438 merged · needs your answer", and stays in its place:

- an answer you haven't read, a question, or a last turn that failed
- an agent that works or waits, or something planned, such as an automation
- a pin or a snooze
- a sandbox with changes that aren't committed, or commits that are nowhere else. Once nothing else keeps the project open, Loft checks the sandbox without waiting for it to sleep. Only the project's [folders](#folders) there count, once it has any, and only repositories with a remote that aren't in a temporary folder. A sandbox that another open project works in too keeps neither of them open

Once that is over, the project settles by itself, at the latest after the wait.

**A project that only holds others** stays in the list as long as one of them does. Once all of them are settled, it settles too, 7 days after you last wrote in it or in one of them.

**You have the last word.** If you reopen a project or write in it, the pull requests that were done before no longer settle it. It then settles after another pull request, or after the days.

## Delete and restore

Deleting a project stops its agents and terminals and hides it at once. For 30 days you can bring it back under **Recently deleted** on the page Projects: its threads, files, memories, credentials and automations return, but what was stopped stays stopped.

If there are projects inside, Loft asks whether they go too or move up one level.
