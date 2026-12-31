# Automations

An automation sends a message to an agent without you: at a time, or when something happens.

Create one with **Automate…** in the menu of a project or thread, or on **Projects → Automations**, where you also see all of them. Or just ask an agent: "check every morning whether the nightly build passed".

## When it runs

- **Once**, at a time you choose
- **Every so often**, such as every two hours
- **At a time of day**, on the days you choose, or as a **Cron** expression
- **On an HTTP request** to an address that Loft gives you, for a webhook
- **On a search result**: when something new appears in a search, such as each new issue with the label `bug`, on GitHub, GitLab or Jira

## Where it works

| Choice                    | What you get                                                    |
| ------------------------- | --------------------------------------------------------------- |
| **New project each time** | its own files and threads, inside the project of the automation |
| **New thread each time**  | the files and environments of the project                       |
| **The same thread**       | an agent that remembers the last run                            |

For a new project or thread, you can choose a model and a [permission level](permissions.md). If the agent asks for something, it waits for you. So allow in advance what it needs in order to finish alone.

## Requests from outside

Protect the address with a secret: a signature as GitHub sends it, or a token as GitLab does. With **Only if**, you choose which requests count, such as `body.action = opened`. The agent gets the content of the request as data, not as your instructions.

An automation runs at most 60 times an hour for requests, and as often for a search.

## When something is missed

If the server was off, an automation for a certain time or an interval runs once when it's back. One for a time of day is skipped if it's more than ten minutes late.

**While its thread or its project is settled,** an automation is paused, and the list says so. Nothing is made up for later. When the thread or project is back, the agent is told once which automations would have run and how often, and the next run is at its usual time. Requests from outside are only counted. **Run now** still works.

Be careful with searches: if the agent's own work brings an issue into the search again, the automation runs again.
