# Files and storage

Files from threads and archives of sandboxes are kept in a storage. At first that is the server's data folder. You can use S3 buckets instead, in **Settings → Storage**. An archive takes about 0.1 GB or more, so many sandboxes need a bucket or a large disk.

Everything in a storage is encrypted with a key that only your `secrets.key` opens, in any storage. The names of the objects say nothing about the files.

## Add an S3 bucket

Under **Storages**, add a bucket with its address, region, name and an access key. Any service that speaks S3 works. The key must be allowed to list, read, write and delete objects. Loft tries all of that before it saves.

Agents can't reach what Loft keeps there, even if you open [other buckets](../guide/equipment.md#s3-buckets) to them.

Choose **Use for new files** in its menu. Older files stay where they are until you move them.

## Move files

**Move all to**, in the menu of a storage, copies everything to another storage, compares each file with the original, and only then deletes the old one. You can keep working meanwhile. If something can't be moved, it stays where it is and is listed, and **Try again** continues.

Remove a storage once it is empty.

## Limits

|                                     |        |
| ----------------------------------- | ------ |
| Largest file in a thread            | 2 GB   |
| Largest file under **Shared files** | 100 MB |
| Largest image that a model sees     | 50 MB  |

## What is copied

What you add to a message is always stored. When an agent shows a file from an environment, Loft copies it only up to 10 MB, or 50 MB for an image. Larger files stay there, and Loft opens them from the environment. Change the limit with **Copy up to, MB**. In the dialog of an environment or template you can choose to copy always, by size, or never. Sandboxes copy everything at first, because they don't last.

**Keep a copy**, at a file in a thread, stores one that wasn't copied.

## What is deleted

| What                                | When                                                               |
| ----------------------------------- | ------------------------------------------------------------------ |
| Files of a project                  | with the project, 30 days after you delete it                      |
| Files older than you choose         | under **Delete files**. Off at first. Pinned projects are left out |
| Output of tools in settled projects | under **Clean up old threads**. Off at first. Messages stay        |
| Uploads that were never sent        | after a day                                                        |

The thread then says "Deleted" where the file was.
