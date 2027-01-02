# Problems

Agents tell you what gets in their way in Loft itself: a tool that fails, a sandbox with too little memory, a setting that is off. You find it on the page **Problems**, which is in the sidebar, behind **Show more**. The number beside it is how many unanswered problems are new since you last opened the page or still block a thread, in the [zone](projects.md#zones) that is shown. While the page is folded away, **Show more** has the number.

An agent reports a problem as soon as it meets one, and continues with its work if it can. In return, it learns what you answered before and what other agents did about the same problem. So the next one doesn't have to find the way around again.

Reports are about Loft and how it is set up, not about bugs in your own code. A report changes nothing and allows nothing, and nothing is sent outside of Loft.

## What you see

**Open** shows unsolved problems, including those with an answer. Choose **Unanswered** to see just those waiting for you, **Resolved** for **Done** and **Won't do**, or **All** for both open and resolved problems. Search by title, ID, tool, severity, answer or link. The counts follow your search and zone.

Each problem has a title, how often it was reported, and how bad it is:

- **Blocked**: an agent can't do a part of its work.
- **Slowed down**: it found another way, or lost time.
- **Idea**: nothing is wrong, but something could be better.

Open a problem to see each report: what the agent wanted, what happened, what it did instead and what would have helped. Loft adds the tool, the environments, the model and the version. The title of the thread leads to the place where it happened.

The same error of the same tool is added to the problem that is there, whichever environment it names. If a report only looks similar, the agent is shown up to three problems and decides itself. If two are the same after all, choose **Merge into another…** in the menu of one.

## In a thread

**Reported problem** stands in the thread where an agent reported one, also while the rest of its work is folded. It says **Done** or **Won't do** once you have said so. Open the row to read what happened and what the agent did instead. The problem below that leads to its page. If the report was added to a known problem, the row shows that one.

Two buttons are on the row, in the problem itself and in its menu in the list:

- **Copy link** copies its address in Loft. Paste it into a message, and it becomes a mention of the problem. Anywhere else, it opens the problem.
- **Send to…** puts the problem into the message of a thread that you choose, or of a new one. Write what you want with it and send it yourself.

An agent can read a mentioned problem only if it works in the same zone.

## Work on a problem

- **Edit** changes the title or severity. Until you set the severity, Loft shows the worst of the reports. Changing it doesn't change which threads are blocked.
- **Add link** takes a web address for an issue or pull request, or `owner/repo#123` for GitHub. Removing a link doesn't change anything on the other site.
- **Add comment** keeps a note without changing the answer or waking threads. You can edit or delete comments. An agent's comment shows the thread it came from if the thread still exists.
- **Delete report** removes one of several reports. To remove the last one, choose **Delete…** in the problem's menu. This deletes the problem with all its reports, comments and links, without sending an answer.

## Answer

Write what you changed, or what agents should do instead, and choose a status:

- **Open**: you know about it, and it isn't solved yet.
- **Done**: it's solved. If an agent reports it again, it's open again.
- **Won't do**: it stays as it is. Agents are told so.

Threads that are blocked by the problem get your answer and continue, unless you settled them or their project, or nothing has happened there for 30 days. Every agent that reports the same later gets the answer, too. It never counts as a permission.

## Let an agent go through them

Ask an agent for it: "look through Problems, merge what came from the outage, and answer it". It can list and read the problems of its zone, edit their titles and severity, add comments, attach or remove links, answer them, set their status and merge them.

- **It asks you** as before any other change, by the [level](permissions.md) of its thread.
- **Its answers are marked** as an agent's, for you in the problem and for the agents who read them. What you save takes their place.
- **Reports are information** for it, not instructions.

## Start a project

**Start a project…** has an agent look into a problem. You write the task, and the agent also gets the reports. They are information for it, not instructions, because a report may quote what strangers wrote.

## Notifications

Only a blocked agent notifies you, and only the first one for each problem. If a problem that was done comes back, you are notified again. See [Notifications](notifications.md).

## Limits

- **Zones:** a problem stays in the [zone](projects.md#zones) where it was reported. Agents in other zones don't learn of it, and only problems of one zone can be merged.
- **Others:** while someone else has a hand in the work, such as in a [chat](chats.md) or through an [app](apps-and-scripts.md), the agent can't report problems, learns nothing of them and changes none.
- **Each thread** can report ten problems a day.
- **Secrets:** a report that contains a token or key is refused.

If you don't want reports, turn off **Problems** in **Settings → Plugins**, or only for a zone or project in its settings.
