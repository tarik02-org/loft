# Environments

An environment is anywhere agents run commands. Without one, a thread still has a workspace on the server, for files and small scripts, but no network and no programs of yours.

| Kind         | What it is                                            |
| ------------ | ----------------------------------------------------- |
| **Server**   | a machine you reach over SSH                          |
| **Computer** | your own computer, with [Loft Link](your-computer.md) |
| **Sandbox**  | a small virtual machine that Loft creates for a task  |

Add and manage servers and computers on the page **Environments**. It also shows how each one is doing: processor, memory and free disk space. Sandboxes have [a page of their own](#find-a-sandbox).

## Add a server

Enter its address and user, and choose an SSH key. Loft shows the fingerprint of the server's key before it connects. Compare it with the server's own, then trust it. If the key changes later, Loft refuses to connect and tells you.

Loft puts a small helper program there, in `~/.local/share/pi/tools` on Linux. No agent runs there, and no key for a model is stored.

## Use one in a thread

Choose environments and folders under the message. You can add one to a running thread as well, and agents can ask you for one. **Add to project** makes it available to all threads of the project.

## Sandboxes

A **template** says what a sandbox is made from: an image, processors, memory, a setup script, and the folders to keep. Create templates on the page Environments. They need [a server that runs sandboxes](../server/sandboxes.md).

You can create a sandbox from a thread: press a template in the list of environments below the message. Agents can create one, too: [by themselves on the level Standard](permissions.md#levels), on **Ask first** and **Colleague** after asking you. **Awake at once** in Settings says how many can run together. Loft looks after it:

| It is        | When                                              | What is left                              |
| ------------ | ------------------------------------------------- | ----------------------------------------- |
| **Awake**    | something runs in it                              | everything                                |
| **Asleep**   | after 15 minutes without activity                 | its disk, and mostly its running programs |
| **Archived** | after 3 days asleep                               | the folders its template keeps            |
| **Deleted**  | after 30 days in the archive, or with its project | nothing                                   |

**If too many are awake**, or the server that runs them is away, agents are told why and wait: a line above the message field says for which sandbox. Loft wakes them one after another once there is one again, and whoever asked first comes first. You never wait behind them.

The next command wakes a sandbox. To keep it, choose **Keep awake** for a while or **Keep for good** in its menu. Change the times in Settings, or in its template.

**To change its size**, choose **Size…** in its menu. The dialog says what that costs before you save. Mostly nothing: programs in it keep running. It has to restart if it gets less memory than it was started with, and once for a sandbox from before this was possible. A disk can only grow. A sandbox that sleeps gets its new size when it wakes.

**If its template has changed**, its row has a mark. A sandbox stays as it is until you choose **Update to the template…** in its menu. For another image or setup script, it's made anew: only the folders to archive stay, both those it had and those the template names now, and the dialog says so before. If only the folders have changed, nothing is made anew: its next archive takes the new ones. Loft doesn't create them in it, so do that yourself if they aren't there. What you changed of this one sandbox, such as its memory, stays too.

**Agents can ask for both**, for a sandbox of their thread: more memory when a build runs out, or the newest template. You get a card with the numbers, as for other risky things, unless the template lets them [grow it without asking](#let-agents-grow-a-sandbox). If it would stop what another thread or you run there, the agent has to say that it means it, and the card shows that.

### Let agents grow a sandbox

To be asked less, enter in the template under **Agents can grow it to** how many processors and how much memory and disk they may give a sandbox by themselves. Up to there, they don't ask you, and they know that from the start. You still get a card

- for more than that, and for anything you left empty,
- if the sandbox has to restart, or is to get what its template says by now,
- wherever you'd be asked [about a new sandbox](permissions.md#levels) from this template, such as on **Ask first**, or while somebody else is involved.

A rule for **Change sandboxes** counts before this. What you enter holds at once, also for sandboxes that are there already, until you delete the template.

### Find a sandbox

The page **Sandboxes** has all of them. You find it behind **Show more** in the sidebar, or from the page Environments. Each is listed by its project, with its own name below, and its server if you have several. Those in trouble come first, then those that are awake.

Search by project, name or template, and press `/` to get to the search. **Filter** narrows the list down by state, template and server, or to those whose template has changed. What you chose stays until you change it. If you show only one [zone](projects.md#zones), you see those of that zone.

## Open one from your terminal or editor

After [signing in from your computer](your-computer.md#the-program-loft), `loft ssh nimbus` opens a shell in the environment `nimbus`, even in one without an SSH server.

**Open in an editor…**, at files, folders and environments, opens VS Code, Cursor or Zed on your computer. The first time, you choose the editor, and Loft shows the two commands that set this up.

## SSH hosts

Servers that you only look after belong in **Settings → SSH**: a router, or a production machine. Loft installs nothing on them. You get a terminal and their files, through one or more jump hosts if needed, and can paste your `~/.ssh/config` to add them.

By default, agents can read there, and ask before every command and change. **Permissions…**, in the menu of a group, sets that for all its hosts at once.

**Use as an environment…** turns a host into one that agents can work in like any other.

## Turn one off

In its menu, you can turn a server off. Loft then leaves it alone, and keeps its settings. What is running there keeps running, and Loft picks it up again when you turn it back on. Pause a computer instead, and let a sandbox sleep.
