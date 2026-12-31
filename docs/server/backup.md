# Backup

Everything Loft keeps is in its data folder, and in PostgreSQL if you use it. Back up both, and keep `secrets.key` in a separate place.

| What                             | Where                                          | Without it                                                                                |
| -------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------------- |
| The database                     | PostgreSQL, or `pglite` in the data folder     | threads, projects and settings are gone                                                   |
| `secrets.key`                    | the data folder                                | credentials, files and archives can never be opened again                                 |
| `blobs`                          | the data folder, or your [S3 bucket](files.md) | files in threads and archives of sandboxes are gone                                       |
| `known_hosts`, `git_known_hosts` | the data folder                                | you confirm the keys of your servers again                                                |
| `/home/node`                     | its own volume                                 | what agents made [on the server itself](sandboxes.md#agents-on-the-server-itself) is gone |

**Keep the key apart from the database.** Whoever has both can read your credentials.

## Make one

With PostgreSQL, use `pg_dump`, and copy the data folder. Loft can keep running.

With the built-in database, stop Loft first, then copy the data folder. A copy made while it runs may not open.

When a new version of Loft or of a plugin converts the built-in database, Loft makes a copy first, in `backups` in the data folder. It keeps the last three, and one for each of the last seven days. To keep one for longer, rename it. For PostgreSQL there is no such copy.

## Restore

- **PostgreSQL:** stop Loft, restore the dump into an empty database, and put the data folder back.
- **The built-in database:** stop Loft, and put the copy of the data folder back. To restore only the database, unpack a file from `backups` into an empty folder `pglite` there.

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
