# Backup

Back up the data folder and, if you use it, PostgreSQL. [On your own computer](#on-your-own-computer) you also need the system keychain.

| What                             | Where                                          | Without it                                                                                 |
| -------------------------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The database                     | PostgreSQL, or `pglite` in the data folder     | threads, projects and settings are gone                                                    |
| `secrets.key`                    | the data folder                                | credentials, files and archives can never be opened again                                  |
| `blobs`                          | the data folder, or your [S3 bucket](files.md) | files in threads and archives of sandboxes are gone                                        |
| `known_hosts`, `git_known_hosts` | the data folder                                | you confirm the keys of your servers again. With several servers, they are in the database |
| `/home/node`                     | its own volume                                 | what agents made [on the server itself](sandboxes.md#agents-on-the-server-itself) is gone  |

**Keep the key apart from the database.** Whoever has both can read your credentials.

## On your own computer

For [Loft installed as a service](install.md#on-your-own-computer), **the data folder alone is not a backup**. Keep `secrets.key` and back up your user account with its keychain. A copy of the folder on another computer or under another user won't open by itself.

- On **macOS** and **Linux**, `secrets.key` names the **Loft Server** entry in your login keychain or Secret Service. Keep that entry for as long as you need the backup.
- On **Windows**, `secrets.key` holds the key encrypted by DPAPI for your Windows account. You need the original profile with its DPAPI keys.
- On **Linux without Secret Service**, Loft logs a warning and keeps the key itself in `secrets.key`, readable only by you. Install `secret-tool` (on Debian, `libsecret-tools`) and start Loft with an unlocked keyring to move it there.

Loft moves an existing key only after reading it back. Older backups still contain the original key, so keep them private. After the move, if the keychain is unavailable, Loft stops rather than replacing your key. Unlock it and start the service again. A version from before the move needs the original `secrets.key`.

## Make one

With PostgreSQL, use `pg_dump`, and copy the data folder. Loft can keep running.

With the built-in database, stop Loft first, then copy the data folder. A copy made while it runs may not open.

When a new version of Loft or of a plugin converts the built-in database, Loft makes a copy first, in `backups` in the data folder. It keeps the last three, and one for each of the last seven days. To keep one for longer, rename it. For PostgreSQL there is no such copy.

## Restore

- **PostgreSQL:** stop Loft, restore the dump into an empty database, and put the data folder back.
- **The built-in database:** stop Loft, and put the copy of the data folder back. To restore only the database, unpack a file from `backups` into an empty folder `pglite` there.

Then start the version of Loft that made the backup, or a newer one that [can open it](compatibility.md#what-works-together).

Loft doesn't start if `secrets.key` isn't the one its database was sealed with. If nobody has the right one anymore, start it once with `LOFT_KEY_IS_LOST=true`. Loft then uses a new key, and you enter every credential again.

## Move to PostgreSQL

You need `pg_dump` and `pg_restore` of PostgreSQL 18. Stop Loft first, and make sure nothing starts it again: two servers on the same data would both answer in chats and run automations.

1. Open a copy of the old database:

   ```sh
   cp -R /old/data/pglite /tmp/pglite
   npx -p @electric-sql/pglite@0.5.17 -p @electric-sql/pglite-socket@0.2.20 \
     pglite-server --db=/tmp/pglite --port=5433
   ```

2. In another terminal, copy it into an empty database, as the user that Loft has there:

   ```sh
   pg_dump --format=custom --no-owner --no-privileges --file=loft.dump \
     'postgres://postgres@127.0.0.1:5433/postgres?sslmode=disable'
   pg_restore --single-transaction --exit-on-error --no-owner --no-privileges \
     --dbname=postgres://loft:…@db:5432/loft loft.dump
   ```

3. End the first command. Copy `secrets.key`, `blobs`, `known_hosts` and `git_known_hosts` into the data folder of the new Loft. If you use Bitwarden, also copy `plugins/bitwarden` without its folder `program`. For the image, they must belong to the user 1000.

4. Start the new Loft with `LOFT_DATABASE_URL`.

The old folder is unchanged. To go back, start the old Loft on it. It won't know what has happened since.
