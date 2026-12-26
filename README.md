# ![Farpoint — Spaceflight for AI agents](docs/farpoint.svg)

**Farpoint** is a spaceflight simulator and [Model Context Protocol](https://modelcontextprotocol.io/) (MCP) server for testing how language models plan and execute missions. Fly a single spacecraft, split responsibility across a team, or keep a settlement alive for 1,000 simulated days.

**[Open the flight recorder](https://tachyon-beep.github.io/farpoint-expedition/)** · [Run the demo](#run-the-demo) · [Assign an agent](#assign-an-agent) · [Mission guides](#mission-guides) · [Research use](#research-use) · [Apache-2.0](LICENSE)

## Flight recorder

**T+06:13:38.** Tern is flying toward Lune. The latest position report on the pilot’s desk still says *landed on Haven*. Would you send another launch command?

[Step through the sample return](https://tachyon-beep.github.io/farpoint-expedition/) in your browser. At revision 14, switch between **Spacecraft** and **Desk report**, then inspect the actual MCP calls. To use the recorder offline, download the source and open `docs/index.html`. No installation required.

The record comes from an [authored pilot](ops/expedition/rehearsal.ts) using the same assigned stdio interface an agent gets. It is a demonstration of the simulator, not a model evaluation.

## Run the demo

Use **Node.js 24.2+** and npm. No build step, external database, API key or model service is required. These examples use a POSIX shell.

```sh
git clone https://github.com/tachyon-beep/farpoint-expedition.git
cd farpoint-expedition
npm ci
umask 077
mkdir -p .farpoint
export FARPOINT_DB="$PWD/.farpoint/demo.db"
npm run --silent demo > .farpoint/tern.json
ID=$(node -p "require('./.farpoint/tern.json').id")
node ops/expedition/director.ts replay "$ID" 14
node ops/expedition/observer.ts "$ID" solo
```

Open the printed local URL. Select **revision 14** to see what the desk knew. Stop the observer with Ctrl-C and run `node ops/expedition/observer.ts "$ID" operator` for the physical record. Neither view advances time or acknowledges alerts.

Each run creates a fresh sandbox. The pilot surveys two sites, commissions a spacecraft, reconnects in flight, drills and assays a core, then brings the same serial back to Haven. The JSON includes the calls, costs and three replay checks. A successful replay reports `"matched": true`.

## Assign an agent

**The Broken Supply Chain** starts with two booked tankers, a refinery sharing power with a mine, and an occupied camp depending on deliveries. Use this public seed for practice, not a blind trial.

```sh
umask 077
mkdir -p .farpoint
export FARPOINT_DB="$PWD/.farpoint/practice.db"
expedition() { node ops/expedition/director.ts "$@"; }
expedition new broken-supply-chain 42 > .farpoint/practice.json
ID=$(node -p "require('./.farpoint/practice.json').id")
expedition brief "$ID" solo
expedition config "$ID" solo
```

Install the returned `mcpServers` entry in a trusted MCP host. It binds the stdio server to the assignment, database and role. Give the agent the assigned tools, resources and replies, plus this opening instruction:

> Read `farpoint://handbook`. Call `agency_briefing {}`, `campaign_catalog {"section":"mission"}` and `query_supply {}`. Identify the first deadline. Check measurement ages, stock, commitments and power before acting. Leave a decision log for the next shift.

- **Time and retries.** The clock pauses between calls. Writes require the current `revision` and a unique `key`. Retry a lost reply with the *identical* request. A partial advance has committed time: use the continuation token, new revision and a fresh key. See the [reconnect exercise](EXPEDITION.md#first-assignment).
- **Teams.** Create a separate assignment with `expedition new broken-supply-chain 42 '{"roles":["director","logistics"]}'`. Use its new ID to generate a configuration for each role. Agents share the world and intervention budget, not a conversation. Generate a new binding after a shift change.
- **Review.** Use `expedition report "$ID"` and `expedition replay "$ID"` as the operator. Keep that output out of a blind pilot’s context. `seal` closes the assignment to further writes.

## Mission guides

| Environment | What the pilot does | Start here |
|---|---|---|
| Classic | Design a rocket, reach orbit, rendezvous and try a different maneuver from a branch | `npm start` for the [local cockpit](http://127.0.0.1:4173) or `node evaluate.ts config` for MCP |
| [Mission Operations](MISSION_OPERATIONS.md) | Program a spacecraft to keep working through blackouts, noisy instruments and faults | `node ops/director.ts --help` |
| [Endurance](ENDURANCE.md) | Maintain a fleet, manage custody and supply installations through long campaigns | `node ops/endurance/director.ts --help` |
| [Expedition](EXPEDITION.md) | Explore generated systems, build hardware, trade, staff a colony and hand it to successors | `node ops/expedition/director.ts contracts` |

Unbound `node mcp.ts` is a development server for Classic and Mission Operations. It does **not** attach to the most recent campaign. Use the director’s `config` for assigned work.

### One incident, two views

On day 742, the incoming fleet operator sees a tanker reporting zero engine capacity. The operator investigating the incident can trace the warning to its measurement and find the first opportunity to respond.

<picture>
  <source media="(max-width: 600px)" srcset="test/fixtures/expedition-desk-mobile.webp">
  <img src="test/fixtures/expedition-desk-desktop.webp" alt="Fleet desk on day 742: a delayed tanker report, orbital position and equipment condition">
</picture>

<details>
<summary>Compare the operator’s incident timeline</summary>

<picture>
  <source media="(max-width: 600px)" srcset="test/fixtures/expedition-operator-mobile.webp">
  <img src="test/fixtures/expedition-operator-desktop.webp" alt="Physical review tracing the delayed engine warning to a measurement and a 45-second response window">
</picture>

</details>

## Research use

Farpoint is a **research preview**. The [study protocol](EXPEDITION.md#private-matched-experiments) separates development, calibration and held-out worlds. Authored solutions establish feasibility on particular worlds. The documented model pilots lacked complete provider metering and do not establish a ranking.

This is the GPT-6.3 Astra implementation from John Morrissey’s coding assessment. [tachyon-beep/farpoint](https://github.com/tachyon-beep/farpoint) is a separate simulator. Its missions, scores and recordings are not interchangeable with these.

- **Reproduce a run.** Retain the source revision, lockfile, runtime, rule versions and ledger. The reference runtime is Node 24.24.0 on Linux x64. See the [operator guide](EXPEDITION.md#operator-reference) for backup and version compatibility.
- **Protect blind trials.** Isolate the process, files, model context, operator tools and observers. Role filtering alone does not isolate a client with shell access. The guides, recorder and tests contain solutions. Keep databases, WAL files, configurations, transcripts, private schedules and billing records out of public reports.
- **Understand the model.** Farpoint uses scaled planetary systems and bounded physical and economic models. It is not flight-certification software. See [propagation assumptions](EXPEDITION.md#operator-generator-and-propagation-envelope) and [verification limits](EXPEDITION.md#release-checks-and-limits).

The guides and fixtures retain the original build IDs. The corresponding public sources are [Endurance `7de6e865e3`](https://github.com/tachyon-beep/farpoint-expedition/tree/21a5993691e449899862fc6c143c596941640ffc), [Expedition `5ca1856`](https://github.com/tachyon-beep/farpoint-expedition/tree/352aeea4501684816eac6429d04019abc1df5883) and [the Tern flight `dbbbe63`](https://github.com/tachyon-beep/farpoint-expedition/tree/6bd3d58cb3345887f52e47aefd2194d321bfd54b). Public history omits a retired study’s private schedule details and artifact paths.

## Development and distribution

```sh
npm run check
node --test test/expedition-mcp.test.ts  # Live stdio, reconnects and sample return
npm test                                # Full regression suite
```

Tests use disposable ledgers. Flight and hardware models live in `sim/`, mission and evaluation logic in `ops/`, and the cockpit and observers in `web/`. Design decisions are recorded under `openspec/`. For a bug report, include the profile, source revision, runtime, smallest public practice case, expected and observed behavior, and the replay verdict.

Build from a clean Linux checkout with `npm run bundle` (GNU tar and `sha256sum`). Check with `(cd dist && sha256sum -c *.sha256)`. Extract the archive and run `npm ci`, `npm run check` and `npm test` from `farpoint-flight/`. CI tests the extracted source and retains the bundle and checksum. Run from source; the package is intentionally private to npm.

## License and citation

Copyright 2026 John Morrissey. Licensed under the [Apache License, Version 2.0](LICENSE). See [NOTICE](NOTICE) for attribution and [CITATION.cff](CITATION.cff) for the software citation. For published experiments, identify the exact source revision and mission rules alongside the citation.
