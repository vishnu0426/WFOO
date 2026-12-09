# SQL Server reader

Runs on a machine inside your network. It reads your SQL Server with a **read-only login** and sends 15-minute call totals out over HTTPS. Needs Node.js 18 or later.

## Set up

1. In the platform: Data Management > Data Feeds > Add a source > Another database. Create it, set it to **Active**, and copy the key (shown once).
2. On your machine: `npm install` in this folder.
3. Copy `calls.example.sql` to `calls.sql` and change the table and column names to yours.
4. Set the password: `set WFM_SQL_PASSWORD=...` (Linux: `export WFM_SQL_PASSWORD=...`).

## Run

```
node index.mjs --server <host> --database <db> --user <user> --query-file calls.sql --test
```
Tries the query and shows the first rows. Sends nothing.

```
node index.mjs <same> --gateway <address> --connector <id> --key <key> --history-from 2026-01-01 --once
```
Sends past history. It waits for review under Data Management > Staged Ingestion.

```
node index.mjs <same> --gateway <address> --connector <id> --key <key>
```
Keeps yesterday and today up to date, every 15 minutes (`--interval-seconds` to change). Run it as a service or scheduled task so it starts with the machine.

Other options: `--port` (1433), `--encrypt`, `--trust-server-certificate`, `--once`.

## What the query must return

| Column | Meaning |
|---|---|
| `queue` | The queue name, as it is in the platform (or an alias of it) |
| `day` | `YYYY-MM-DD`, as text |
| `time` | Start of the quarter hour, `HH:MM`, as text |
| `volume` | Calls offered in that quarter hour |
| `ahtSec` | Optional. Average handle time in seconds. Leave blank if nobody was answered |
| `abandoned` | Optional. Leave the column out if you do not record it |

It must be one `SELECT`, with `{from}` and `{to}` where the dates go (both days are included).

**Days and times must be in the organisation's time zone** as set in the platform. If your database stores UTC and the platform is on another zone, convert in the query with `AT TIME ZONE`.

## Not yet verified

Tested against a stand-in database and a real gateway. It has not been run against a real SQL Server.
