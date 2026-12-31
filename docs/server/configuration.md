# Configuration

Loft reads these variables when it starts. Everything else is in Settings, in the app.

None is required. For a server, you mostly set `LOFT_ORIGIN`, and sometimes `LOFT_DATABASE_URL`. [`.env.example`](../../.env.example) is a starting point: `pnpm start` and [compose.yaml](../../compose.yaml) read a copy of it named `.env`.

## The server

| Variable                 | Default             |                                                                                                                                                       |
| ------------------------ | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LOFT_ORIGIN`            | none                | The address you open Loft at, such as `https://loft.example.com`, without a path. Without it, Loft only answers on `localhost`. See [HTTPS](https.md) |
| `LOFT_DATABASE_URL`      | none                | PostgreSQL 18 or newer. Without it, Loft uses its built-in database in the data folder                                                                |
| `LOFT_DATA_DIR`          | `.data`             | The data folder. The image uses `/data`. See [Backup](backup.md)                                                                                      |
| `LOFT_HOST`, `LOFT_PORT` | `127.0.0.1`, `4400` | Where the server listens. The image uses `0.0.0.0`                                                                                                    |
| `LOFT_STOP_PATIENCE`     | `1 minute`          | How long a stopping server [waits for answers](install.md#stop-it)                                                                                    |
| `LOFT_HARD_RESTART`      | `false`             | Offers [Hard restart](updates.md#restart-the-server). Set to `true` only if a service manager starts Loft again when it exits                         |
| `LOFT_LOCAL_ENVIRONMENT` | `false`             | Lets agents work [on the server itself](sandboxes.md#agents-on-the-server-itself). It is on for Loft on your own computer                             |
| `LOFT_KEY_IS_LOST`       | `false`             | For one start, if [`secrets.key` is lost](backup.md#restore)                                                                                          |

## Models and programs

| Variable                                        | Default              |                                                                                          |
| ----------------------------------------------- | -------------------- | ---------------------------------------------------------------------------------------- |
| `LOFT_ANTHROPIC_API_KEY`, `LOFT_OPENAI_API_KEY` | none                 | Offers the models of Anthropic or OpenAI. You can also add them in **Settings → Models** |
| `LOFT_MODELS_DEV_URL`                           | `https://models.dev` | Where sizes and prices of models come from. `off` stops asking                           |
| `LOFT_CLAUDE_PROCESSES`                         | `24`                 | How many agents can work with Claude Agent at once                                       |
| `LOFT_CLAUDE_PROGRAM`                           | none                 | The program of Claude Agent on this server, instead of a downloaded one                  |
| `LOFT_BITWARDEN_CLI`                            | none                 | Bitwarden's program on this server, instead of a downloaded one                          |

A key without `LOFT_` before its name, such as `OPENAI_API_KEY`, is never used.

Behind an HTTP proxy, set `HTTPS_PROXY` and `NO_PROXY` for Git, which reads repositories of skills.

To download programs from a mirror, set **Download from** on the page of the plugin in **Settings → Plugins**.

## Logs, traces and metrics

What they contain is in [Logs, traces and metrics](telemetry.md).

| Variable                                                              | Default         |                                                                             |
| --------------------------------------------------------------------- | --------------- | --------------------------------------------------------------------------- |
| `LOFT_LOG_LEVEL`                                                      | `info`          | `debug`, `info`, `warn` or `error`                                          |
| `LOFT_LOG_FORMAT`                                                     | `text`          | `text` or `json`                                                            |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                         | none            | The collector, such as `http://localhost:4318`. Without it, nothing is sent |
| `OTEL_EXPORTER_OTLP_HEADERS`                                          | none            | `name=value,other=value`, percent-encoded                                   |
| `OTEL_EXPORTER_OTLP_PROTOCOL`                                         | `http/protobuf` | or `http/json`                                                              |
| `OTEL_EXPORTER_OTLP_COMPRESSION`                                      | `none`          | or `gzip`                                                                   |
| `OTEL_EXPORTER_OTLP_TIMEOUT`                                          | `10000`         | milliseconds                                                                |
| `OTEL_LOGS_EXPORTER`, `OTEL_TRACES_EXPORTER`, `OTEL_METRICS_EXPORTER` | `otlp`          | `none` leaves one out                                                       |
| `OTEL_METRIC_EXPORT_INTERVAL`                                         | `60000`         | milliseconds                                                                |
| `OTEL_SERVICE_NAME`                                                   | `loft`          | The app is the same name with `-web`                                        |
| `OTEL_RESOURCE_ATTRIBUTES`                                            | none            | Added to everything, such as `deployment.environment=home`                  |
| `OTEL_SDK_DISABLED`                                                   | `false`         | `true` turns the export off                                                 |

Each `OTEL_EXPORTER_OTLP_…` also exists for one signal, such as `OTEL_EXPORTER_OTLP_LOGS_HEADERS`. `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` is then the full address.

If an `OTEL_…` variable is wrong, Loft starts without the export and says so in the log and in **Settings → Diagnostics**. If `LOFT_LOG_LEVEL` or `LOFT_LOG_FORMAT` is wrong, it doesn't start.

## Set by the image

You only need these if you run Loft another way.

| Variable           |                                                               |
| ------------------ | ------------------------------------------------------------- |
| `LOFT_WEB_DIR`     | The built app and documentation. Must contain `index.html`    |
| `LOFT_PLUGINS_DIR` | Plugins that come with Loft and can be turned on              |
| `LOFT_LINK_DIR`    | The programs that Loft gives to computers and sandbox servers |
| `LOFT_VERSION`     | The version shown in **Settings → Diagnostics**               |

## To try and to develop

| Variable                 | Default                 |                                                                                                       |
| ------------------------ | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `LOFT_DEMO`              | `false`                 | Adds a stand-in for a model, and environments that are only folders on the server and protect nothing |
| `LOFT_DEMO_PACE`         | `60`                    | How many tokens a second the stand-in writes                                                          |
| `LOFT_SERVER`            | `http://127.0.0.1:4400` | Where `pnpm dev:web` finds the server                                                                 |
| `LOFT_TEST_DATABASE_URL` | none                    | A PostgreSQL server for tests                                                                         |
| `LOFT_TEST_S3`           | none                    | A real bucket for tests: `"endpoint bucket id secret"`                                                |
