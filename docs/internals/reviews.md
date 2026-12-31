# Reviews

An agent on a model of another vendor reads a pull request before a person does. This page is for both: what the reviewer looks for, and what the author does with it.

A reviewer always finds something. What counts is whether it's worth mending in this pull request, and not only whether it's true.

## What is worth mending

What **this pull request** breaks or does wrong, if one of these is so:

- Somebody meets it in normal use.
- Work or data is lost, or a secret or a permission gets out.
- The owner would send it back for [its form](#the-form-of-the-code).

All else stays as it is, also where it's true:

- a case that one has to construct: two things in the same second, an answer that no service gives, a setting that nobody has
- what was so before
- hardening, a nicer form, a better name, one more test
- what lint, types and tests say by themselves, and what the description names as left out

## For the reviewer

You only read: change no file, start nothing, and write nothing on the code host.

1. Read [AGENTS.md](../../AGENTS.md), the description, and the pages of `docs/` about the parts that change.
2. Go through the diff. Follow each change to who calls it, and to what beside it does something alike.
3. Ask of each change:
   - What does a person or an agent meet now that is wrong, lost, done twice, or told as something else?
   - What worked before, and no longer does?
   - Which list has to know of it, such as routes, tables, tools or kinds, in tests too? Look for a neighbor by its name in the whole repository.
   - Where does it belong and is missing: on a phone, in the desktop app, for agents, in the guide?
   - What is there already and made a second time, or was never asked for?
4. Follow each finding to the line where it goes wrong. Keep those that you can show and that are [worth mending](#what-is-worth-mending).

Answer with at most five, the worst first:

```text
**What goes wrong**, in a sentence. `path:line`
Who meets it, and how: the steps in normal use.
Mend: the smallest change.
```

If there is none, answer `All clear` and nothing else. That is a good answer.

### The form of the code

What the owner has sent back more than once. One finding is for all places of a kind.

- **A case has a name.** What can come of something is decoded once, at the border, into cases with a `_tag`. To send back: `"field" in value`, or a `null`, `""` or flag that stands for a case and is asked about again further down.
- **What is there is used**: a module of Effect, a library that is installed, `@loft/utils`, `@loft/ui`. To send back: the same by hand. Look first that what you name is really there.
- **A failure leaves a trace.** To send back: an error or a defect that ends in nothing, without a line in the log or a reason why.
- **React asks React.** To send back: `document.querySelector`, or sizes measured by hand, for what a ref or the library in use does.

## For the author

1. **Start one reviewer** as a subagent, once the checks are green and before you report. Take a strong model of another vendor than your own, or else another one of the same vendor. If you have no other model, say in your report that nobody has read it. A second one, on a third model, is only for a migration, for access or secrets, or where data can be lost.
2. **Tell it** where the checkout is, the commits of base and head, what was asked for in the person's own words, and to go by "For the reviewer" on this page. Change nothing in that checkout while it reads.
3. **Check each finding** in the code, and mend what is worth it, with a test where [one is worth it](testing.md#which-ones). If that adds more than a tenth to the pull request, or a new mechanism, leave that part out of it, or ask with the smaller way.
4. **One round.** A second is only for a change of how something works that came of the first, and looks at that alone. There is no third.
5. **Report in a line**: how many findings there were, how many you mended, and what of the rest is worth knowing. The rest gets no code, no test and no issue.
