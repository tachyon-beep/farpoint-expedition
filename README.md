# Farpoint

Farpoint is a spaceflight simulator and mission evaluation server for autonomous agents. A pilot or a team works through **Model Context Protocol (MCP)** over stdio. The operator can review what actually happened, what each desk knew at the time, and whether replay produces the same result.

A flight can end at touchdown. An Expedition can continue for 1,000 days: survey a world, design and fly the hardware, keep a settlement supplied, replace its operators, then leave it to run without intervention. A separate 60-day isolation trial tests whether the infrastructure can keep working.

![A fleet desk reviewing a delayed tanker report, its orbital position and equipment condition on day 742](test/fixtures/expedition-desk-desktop.webp)

## Run a mission without an LLM

Use **Node.js 24.2 or later** with npm. For reproducible experiments, use the tested Node **24.24.0** on Linux x64 and keep the source revision and lockfile with the ledger. Run from the source root. No build step, external database, API key or model service is required.

```sh
npm ci
umask 077
export FARPOINT_DB="$PWD/.farpoint/demo.db"
npm run --silent demo
```

Each run creates a fresh Expedition sandbox. An authored pilot uses the actual MCP client to build a vehicle, fly to Lune, collect a sample and return it to Haven. The pilot reconnects during the mission. The JSON result includes the campaign `id`, sample serial, costs, commands and three replay checks. Copy the `id` into `ID` in the same shell:

```sh
node ops/expedition/director.ts replay "$ID"
node ops/expedition/observer.ts "$ID" solo
```

Open the printed local URL. `solo` shows the evidence delivered to that desk. Stop the server with Ctrl-C and replace `solo` with `operator` for physical history and incident investigation. The observer is read-only. It does not run the simulation or acknowledge alerts.

## Assign an agent

Start with **The Broken Supply Chain**. Two tankers are booked, a refinery shares its power supply with a mine, and an occupied camp depends on the deliveries. The following creates a practice run, not a blind evaluation. Seed 42 is public.

```sh
export FARPOINT_DB="$PWD/.farpoint/practice.db"
expedition() { node ops/expedition/director.ts "$@"; }
expedition new broken-supply-chain 42
# Set ID to the id returned by new, not the demo id.
expedition brief "$ID" solo
expedition config "$ID" solo
```

Use the returned `mcpServers` entry in the trusted MCP host. It supplies the Node executable, absolute server path, database and desk binding. The agent should see only the assigned tools, resources and replies. Give the pilot this starting instruction:

> Read `farpoint://handbook`. Call `agency_briefing {}`, `campaign_catalog {"section":"mission"}` and `query_supply {}`. Identify the first deadline and check measurement ages, available stock, commitments and power before acting. Maintain a decision log for the next shift.

The clock pauses between calls. Writes require the current `revision` and a unique `key`. Retry a lost reply with the **identical** request. A partial advance has committed time; use its continuation token with the new revision and a fresh key. An uplink acknowledgment is not proof of execution. See the [reconnect exercise](EXPEDITION.md#first-assignment).

For a team, create a new practice mission with `expedition new broken-supply-chain 42 '{"roles":["director","logistics"]}'`. Run `config` separately for each role. They share the world and intervention budget, not a conversation. After a shift change, generate the replacement's binding.

Inspect progress with `expedition report "$ID"` and verify the recorded history with `expedition replay "$ID"`. Do not send operator output back to a blind pilot. `seal` closes the assignment to further writes; it is not a pause button.

## Choose a simulation

| Profile | What it exercises | Entry point |
|---|---|---|
| Classic | Short flight challenges, vehicle design, orbital transfers, rendezvous, preview and branching | `npm start` for the cockpit at `http://127.0.0.1:4173`; `node evaluate.ts config` for MCP |
| [Mission Operations](MISSION_OPERATIONS.md) | Delayed telemetry, onboard programs, instrument uncertainty and fault recovery | `node ops/director.ts --help` |
| [Endurance](ENDURANCE.md) | Long campaigns, maintenance, custody, industrial supply and shared agency decisions | `node ops/endurance/director.ts --help` |
| [Expedition](EXPEDITION.md) | Generated systems, discovery, fabrication, workforce, contracting, science, automation and succession | `node ops/expedition/director.ts contracts` |

`node mcp.ts` (or `npm run --silent mcp`) without a binding is a development server for Classic and Mission Operations. It does **not** attach to the most recent campaign. Use `config` for assigned work. The web cockpit and the two campaign observers are separate interfaces.

## Evidence and limits

- The [operator guide](EXPEDITION.md#operator-reference) covers the ledger, role views, backup and rollback. SQLite defaults to `.farpoint/flights.db`. Keep databases, WAL files, generated configurations, transcripts, private schedules and provider receipts outside any public release.
- The [study protocol](EXPEDITION.md#private-matched-experiments) separates development, calibration and held-out worlds. For blind trials isolate the process, files, model context, operator tools and observers. Role filtering alone does not isolate a client with shell access. These manuals and tests contain solutions.
- Authored witnesses establish feasibility for particular worlds, not model performance. The documented independent pilots lacked complete provider metering and do not establish a model or team ranking.
- Farpoint uses scaled planetary systems and bounded physical and economic models. It is not flight-certification software. See [propagation assumptions](EXPEDITION.md#operator-generator-and-propagation-envelope) and [verification limits](EXPEDITION.md#release-checks-and-limits).

## Verify and distribute

```sh
npm run check
npm test
# A narrower check of real assigned stdio clients, reconnects and sample return:
node --test test/expedition-mcp.test.ts
```

Tests use disposable ledgers. `sim/` contains the flight and hardware models; `ops/` contains mission logic, persistence and evaluation; `web/` contains the cockpit and observers. The repository also records design changes under `openspec/`.

For a source release, run `npm run bundle` from a clean checkout on Linux with GNU tar and `sha256sum`. Verify with `(cd dist && sha256sum -c *.sha256)`. Extract the archive and run `npm ci`, `npm run check` and `npm test` from `farpoint-flight/`. CI tests this extracted tree and retains the archive and checksum. It does not publish to a registry. The package is intentionally private to npm: run it from source, not from `node_modules`.
