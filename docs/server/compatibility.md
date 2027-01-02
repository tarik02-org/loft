# Compatibility

Which versions of Loft work together, and in which order you update them.

**There are only nightlies now, and they have [no guarantees](#nightlies).** All else on this page counts from the first stable release. Loft doesn't keep to all of it yet: it lets you skip a minor version, and turns away programs that speak an older protocol. [What is missing](../internals/releasing.md#before-the-first-stable-release) comes before that release.

## What works together

In 0.3.4, the **minor version** is 0.3, and 4 is the **patch**. A patch never changes what works together, so only the minor version counts:

| With Loft 0.3                                  | Works                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| The data of Loft, or a backup                  | from 0.2 or 0.3                                                                      |
| Loft Link and the program `loft`               | from 0.2 or 0.3                                                                      |
| The program on your servers for sandboxes      | from 0.2 or 0.3                                                                      |
| The image or single file that Loft starts from | from 0.2 or 0.3                                                                      |
| The desktop app, with the Loft Link it brings  | from 0.2, 0.3 or 0.4                                                                 |
| Native apps, once there are any                | from 0.2, 0.3 or 0.4                                                                 |
| The web app                                    | always, as it comes from Loft itself                                                 |
| Plugins                                        | with [the same contract number](../plugins/publishing.md#the-number-of-the-contract) |

- **Loft Link has version numbers of its own.** What counts is the version of Loft it came with.
- **A page that was open during an update** is older than Loft until it reloads. It does so once you'd lose nothing by it. If it no longer fits before that, it says "Loft was updated".
- **MCP and other services** have rules of their own.

## Update to the next minor version

Update Loft first, then the rest:

1. **Finish the last update.** Whatever is still from the minor version before yours, such as Loft Link on a computer, has to come to yours first. The next Loft won't work with it.
2. **Update to the last patch** of the minor version you have. This is recommended, but any patch will do.
3. **[Back up](backup.md)**.
4. **Update Loft to the next minor version**, ideally to its last patch. Never skip a minor version. After the last 0.x comes 1.0.
5. **Update Loft Link and the programs for sandboxes** in **Settings → Updates**. If Loft runs from an image or a single file and updates itself, also replace [that image or file](updates.md#update-by-hand) with the one of the version you now have. You can take your time, but do it before the next minor version of Loft.

The desktop app can come before or after Loft. A plugin whose contract number no longer fits doesn't start until you update it.

For example, you have 0.2.3, and everything else is from 0.2 too. The last patch of 0.2 is 0.2.7, and the last one of 0.3 is 0.3.4:

1. Update Loft from 0.2.3 to 0.2.7. You can skip the patches in between.
2. Update it from 0.2.7 to 0.3.4. Loft Link from 0.2 still works.
3. Update Loft Link and the rest. Now you're ready for 0.4.

## Go back

- **Within a minor version**, start an older patch [on the same data](updates.md#go-back).
- **To the minor version before**, [restore a backup](backup.md#restore) from before the update.

## Nightlies

Nothing is guaranteed from one nightly to the next, or between parts from different ones. After an update of Loft, update the rest as well.

Loft tries to keep your data readable and converts it, so you can go straight to the newest nightly. [Back up](backup.md) first. [Updates](updates.md#while-there-are-only-nightlies) says when you can go back.

The same holds for versions of the [Edge](updates.md#edge) channel.
