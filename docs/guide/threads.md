# Threads

A thread is one conversation with an agent. It keeps running while the app is closed, and after the server restarts.

## Write a message

Enter sends, and `Shift+Enter` begins a new line. With the keyboard on the screen of a phone or tablet, Enter begins a new line, and the button sends.

These signs work wherever you write one:

| Type | To                                                                                  |
| ---- | ----------------------------------------------------------------------------------- |
| `@`  | mention a thread, project, terminal, environment or other [equipment](equipment.md) |
| `$`  | call a [skill](equipment.md#skills)                                                 |
| `/`  | run a command or call a skill, at the beginning of the message                      |

You can also drag tabs, files, rows of the sidebar, rows of [Glance](workspace.md#glance), and pull requests and issues from their list into the message. The agent can read whatever you mention.

**Files, pictures and captures** that you paste, drop or add also stand in the text, where the cursor was or where you dropped them. So you can write "this one looks right, that one doesn't", and the agent knows which is which. Copy a name in the text to use it again, or drag it elsewhere. A file leaves the message with the last place that names it, and undo brings back both. Removing it above the text removes it there, too. In your answers to an agent's questions it works the same.

**Commands** such as `/model`, `/level`, `/compact`, `/fork` and `/add` are carried out by Loft, and the agent never sees them. Files in `.claude/commands` and `.opencode/commands` of your project's folders are listed too: their text is sent as your message.

**While the agent works**, a message you send reaches it between two steps. Until the agent has it, the message says **Waits**, on all your devices. If the agent stops before that, the message goes along with your next one, and **Take back** returns it to the field.

### Quote something

Select text in an answer and choose **Cite**. For one item of a list, point at it with the mouse and press the reply button beside it. The words appear below your message, with room for a comment on each. To send words to another thread, choose **Forward…**, with a line of your own if you like. They keep a link to where they came from.

**Agents quote too:** in an answer, with a question, and in what they give to other threads and get back from them. A quotation says who said it, in which thread and when, and has the files that came with it. The words are always those that were said there, and not the agent's. Press it to go there. If it came through several threads, **Handed on** shows the way.

### Put a message aside

- **A draft** is kept as you type, on all your devices. A new thread shows up as "Draft" until you send it.
- **The stash** is for later: `Mod+S` puts away what you wrote, with its files, and brings it back in any thread.

A password or token doesn't belong in the text, where it stays readable. Add it with **+ → Credential…** instead, and the thread only keeps its name.

`Mod` is ⌘ on a Mac, and Ctrl everywhere else.

## Answer the agent

An agent can ask for permission, ask you to choose or fill in a form, or ask for a credential. Its question is the last thing in the thread. If you're reading further up, a line above the message field leads to it.

Press `1`, `2` and so on to choose, and Enter to confirm. The agent hears your first answer, from whichever device it comes.

## Stop and continue

`Escape` stops the agent. While the message field is empty, the send button then lets it continue from where it was. The same button is there after a failure.

If a provider's **limit** is reached, you can continue right away with another model, or choose **Resume at reset**. The agent then continues by itself about a minute after the limit ends.

## Try again another way

- **Edit from here**, at a message you sent, and the thread continues from there. The earlier version stays: arrows on the message switch between them.
- **Fork from this answer** starts a second thread with everything up to that point. Both then go their own way.

Only the conversation goes back. Files, environments and anything sent elsewhere stay as they are. A fork shares its project, and so its files and sandboxes.

## Long threads

A model can only read so much at once. When a thread gets long, Loft **compacts** it: a summary takes the place of the older part for the model. You still see and can search everything.

- By default, this happens at 80 % of what the model can read, or before its price goes up. A large thread that rests is also compacted when that makes your next message cheaper.
- `/compact` does it now, and you can add what the summary should keep.
- **Continue from the full thread**, at the summary, undoes it until you've written something new.

**Context**, behind the context bar of [Glance](workspace.md#glance), shows what the model gets to read and how much room each part takes.

## Change the model or harness

Choose another model at any time. If it runs on another [harness](models.md#harnesses), such as Claude Agent in place of Pi, the thread is handed off: the new agent gets a record of what was said and done. The model picker says beforehand how, and what it costs. When both the harness and the model change, one line in the thread names them together.

## Settle a thread

**Closing its tab only hides a thread.** It stays in the sidebar, and its agent continues and hears of all that it waits for. A click on its row brings the tab back.

When you're done with a thread, choose **Settle** in its menu, or swipe its row to the right on a phone. It then moves out of the list and is left in peace, like a [settled project](projects.md#snooze-and-settle): whatever its agent is doing continues, but a planned **Resume at reset** is canceled, and events, watched pull requests and automations wait until it's back. **Undo** takes it back.

**A thread also settles by itself,** by the same rules and settings as its project:

- once all pull requests it worked on are merged or closed, and nothing else happens there for an hour. Until then it's dimmed and below the others, and **Keep open** ends that for this time
- after 7 days without anything new

It never does while its agent works, waits or asks something, while there's an answer you haven't read, while an automation writes to it, or if it answers in a chat. Work that is only in a sandbox keeps the project, not the thread.

**The last open thread stays,** and goes with its project. If a project has only one thread, **Settle** settles the project. Once you've settled each of several, the project's work counts as done.

Settled threads are behind a line such as "3 settled" below the project's others, on the project's page, and behind **+**. A project with only one open thread stays a single row without that line. You can read one and it stays settled: nobody is woken. It comes back with **Reopen**, above the message field or in its menu, with a message, an answer, or the end of a command that its agent started. If its project was settled, that's back too.
