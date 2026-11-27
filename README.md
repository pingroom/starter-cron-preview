# Cron preview with PingRoom

Preview an imported cron schedule before installing it. A named owner uses PingRoom to confirm how its two day fields combine; code then lists UTC occurrences in a fixed window and counts every match. Use the result to catch an unexpected weekday or month-end run before adapting the schedule to your scheduler.

This starter writes local JSON. It never installs a schedule, executes commands or creates reminders.

## Try it offline

Choose **Use this template**, clone your copy and use Node.js 22 or newer:

```sh
npm ci
npm test
npm run demo
```

The demo compares Either, Both and Unknown for three fictional rules around a leap day. Tests and demos use published `@pingroom/sdk` **0.9.0** with local mock transports. After installation they need no credentials or network and send no live pings. Dependencies are pinned in the lockfile; `.npmrc` requests a 14-day release age where supported by npm.

## Prepare the preview

```sh
cp examples/cron.json cron.json
cp config.example.json config.json
npm run preview
```

| Field | Contract |
| --- | --- |
| `scheduleId` | 1–40 characters: lowercase letter first, then lowercase letters, digits, `_` or `-`. |
| `title`, `context` | Nonempty trimmed single lines, at most 40 and 80 UTF-16 units. Identify the schedule and the documentation for its day-field convention. |
| `from`, `to` | Exact `YYYY-MM-DDTHH:mm:00Z` UTC minutes, both in 2000–2099. The window includes `from`, excludes `to`, and must be positive and at most 31 days. |
| `rules` | 1–8 objects with exactly `id` and `expression`. IDs use the `scheduleId` format, at most 24 characters, and must be unique. |

Expressions have exactly five fields separated by single spaces:

```text
minute hour day-of-month month day-of-week
0      9    29           *     1
```

| Field | Values |
| --- | --- |
| minute | 0–59 |
| hour | 0–23 |
| day of month | 1–31 |
| month | 1–12 |
| day of week | 0–6, Sunday = 0 |

Each field accepts literal `*`, an integer, an ascending inclusive range such as `1-5`, or a comma list such as `1,3-5`. Repeated and overlapping values form a set: `1,1,2-4,3-5` means `1,2,3,4,5`. Leading zeros, wildcard lists, steps (`*/5`), names, Sunday `7`, macros, seconds/year fields, commands and comments are rejected. Fields are limited to 96 characters and expressions to 240.

This is an explicit numeric subset, not a complete crontab parser. An importer must reject unsupported fields or translate them explicitly with separate tests. UTC is fixed; offsets, local time zones, daylight-saving transitions, scheduler downtime and catch-up behavior are outside the model.

The day-field convention applies only when **neither day field is literal `*`**:

- **Either (OR):** a matching day of month or day of week is enough.
- **Both (AND):** both day fields must match.
- If one day field is literal `*`, the other controls the day. Two literal stars allow every day.

Minute, hour and month must always match. A full numeric range remains restricted: `0 0 1-31 * 1` under Either matches every calendar day, while `0 0 * * 1` matches Mondays. An impossible day, such as February 31, can still produce weekday matches under Either when the weekday field is restricted.

The [OpenBSD crontab manual](https://man.openbsd.org/crontab.5) documents numeric lists/ranges and the restricted-day OR convention. Both is an explicit alternate convention for a documented source; it is not a claim that all cron implementations support AND. Confirm your scheduler's full behavior separately before installation.

Preview validates the calendar without rolling invalid dates forward. Extra fields, sparse arrays, malformed Unicode and control/format characters are rejected. The input file is limited to 64 KiB and the Question to 500 UTF-16 units. Preview shows the original input, expanded fields, snapshot hash and exact Question without connecting.

## Connect and confirm the convention

Install [PingRoom](https://pingroom.io/i), then:

```sh
npm run connect
npm run inspect
```

Approve pairing and grant a standard private room containing the schedule owner, with room-list and Question create/read permissions. Verify the person in the app and enter their exact member UUID and a descriptive label in `config.json`. Names alone do not establish identity.

For an existing granted connection, copy `.env.example` to `.env` and set **both** `PINGROOM_TOKEN` and `PINGROOM_ROOM`. Blank or partial pairs are rejected; credential sources cannot be mixed.

```sh
npm run preview
npm start
# After the owner answers:
npm start
npm run export
```

Each run creates at most one direct, 15-minute Question or reads the original Question once. Choices are **Either (OR)**, **Both (AND)** and **Unknown**. Ask the owner to review the local preview and the source scheduler's documentation first. The Question includes a short snapshot hash to identify that preview.

PingRoom receives the schedule ID, title/context, rule count, convention explanation, snapshot reference, owner UUID, attempt identifier and input/rules/policy hashes. Expressions and the window stay local. Keep sensitive data out of metadata. Missing, Unknown, expired, cancelled, invalid or misattributed answers withhold analysis and export. There is no background polling or replacement Question.

## Read the result

```sh
npm run status
npm run report
npm run export
```

These commands are local and need no credentials. `report` writes `.cron/report.json`, including incomplete answer evidence. A verified convention allows `export` to write private `.cron/occurrences.json`, containing the original input, attributed answer, hashes and analysis.

`analysis.window` records the exact half-open window and its minute count. `coverage: "complete"` means every minute in that window was evaluated. Each rule records:

- `matchCount`: all occurrences in the window.
- `occurrences`: the earliest **up to 256** timestamps, in chronological order.
- `returnedCount`, `omittedCount`, `truncated`: explicit list coverage. A truncated list still has a complete match count.
- `dayFields`: whether each day field was syntactically unrestricted.

`totalMatched` counts **rule–occurrence pairs**, not unique timestamps across rules. `truncatedRuleCount` counts rules whose lists were capped. Top-level `status: "complete"` means the owner's convention was verified; zero matches only means no matches in this window. It does not prove the rule never runs.

## Adapt and resume

Export your scheduler's five numeric fields into `cron.json`, preserving the original text and documented day convention. Inspect commands separately; commands are not input to this starter. The pure API is independent of PingRoom:

```js
import { analyzeSchedule } from './src/model.js';

const result = analyzeSchedule(input, 'either');
// Inspect result.rules and their complete counts before consuming capped lists.
```

`parseExpression(expression)` exposes expanded values and literal-star flags; `cronPlan(input, choice)` withholds analysis for null or `unknown`. The CLI adds attributed human confirmation. Build your own importer and scheduler adapter; this starter does not install schedules or deploy anything. Increasing bounds requires corresponding output-size and performance tests.

Real inputs, configuration, credentials, state and outputs are ignored by Git. Keep `.cron/` and `.pingroom/` private on persistent storage. Writes are atomic under a local lock. Sessions bind the entire input, owner, room and credentials; changed expressions, metadata or windows cannot reuse an existing answer. A refused export preserves older output. Consume it only after a successful export with the expected source and policy hashes.

A lost creation response leaves `create_unknown` and never triggers an automatic resend:

```sh
npm run status
npm run find-id
npm run recover -- EXACT-QUESTION-UUID
```

Recover only the original Question. An empty bounded search does not prove creation failed. Resolve or revoke uncertain/expired pairing in Connected Agents before archiving its pending record. Remove a stale `.lock` only after confirming its process stopped. Keep the original input and session while resolving uncertainty.

Run commands serially. Exit codes: `0` complete selection/local result; `1` invalid setup/evidence or refused export; `2` incomplete/Unknown/failed answer; `3` ready/pending/interrupted; `4` uncertain creation. Local status/report return 0 even for incomplete states; inspect their JSON. A completed preview with no occurrences or truncated lists also returns 0.

Tests cover numeric grammar, day-field conventions, leap years, month ends, exact window boundaries, truncation counts, maximum exports, provenance, recovery, pairing and real CLI subprocesses. GitHub Actions checks Node.js 22 and 24. Live phone delivery is not tested. MIT licensed.
