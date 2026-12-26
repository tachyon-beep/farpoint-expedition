# Proposal

## Why

Farpoint can test an individual expedition, but Mission Operations ends after at most 20 days, less than even a nominal Haven–Vesper transfer. **Farpoint: Endurance** asks whether an autonomous agent or team can establish, operate, maintain and expand an interplanetary network that keeps its crews alive, produces science and survives the withdrawal of its operators.

## What Changes

- Introduce an opt-in campaign world that can span ten simulation years and at least 128 spacecraft. Advance to decisions, not fixed polling intervals. Preserve subsystem consequences, delayed evidence and reproducibility through warp, disconnects, handovers and restarts.
- Make delivered capabilities the unit of progress. A crew needs usable supplies at its location; a purchase, reservation, shipment in flight or last week's inventory report is not delivery. Connect finite inventories, local energy, construction, manufacturing, repair, science and physical transport.
- Give agents responsibility for vehicle design, route qualification, maintenance policy and recovery. Let exposure, wear, shared hazards and missed commitments create demands. Automation executes bounded, agent-authored plans; no hidden dispatcher chooses a rescue or solves a route.
- Give an organization durable plans, evidence, roles, spending limits, watches and handovers through headless MCP. Provide a read-only human Operations Center with separate evidence and operator views.
- Evaluate nine campaigns, including **The Second Window**: sustain Haven–Vesper service across two distinct transfer opportunities for 450 days, then survive another 60 days without new ground intervention. Separate physical feasibility, reference policy performance and independent blind trials.
- Retain existing flights, the 27-scenario baseline, Darkstar, Mission Operations, their recorded trials and the cockpit. No breaking replacement of those interfaces. This is not a general market, population simulation, graphics overhaul or a second spaceflight engine.

## Capabilities

### New Capabilities

- `campaign-time`: Shared clock, multirate physical evolution and bounded advancement without skipped consequences.
- `world-history`: Durable asset registry, versioned checkpoints, histories, retry semantics and deterministic replay.
- `material-custody`: Local inventories, provenance, reservations, transfers and conservation across physical and planned work.
- `facility-operations`: Commissioning, construction, production, storage and local energy networks.
- `reusable-transport`: Equipment exchange, vehicle turnaround, cargo journeys and qualification of recurring flight procedures.
- `asset-reliability`: Usage-dependent deterioration, correlated hazards, inspection, maintenance and recovery.
- `agency-strategy`: Finite procurement, recurring obligations, optional opportunities and useful scientific discoveries.
- `agency-planning`: Versioned plans, organizational knowledge, forecasting, dependency tracking and attention management.
- `agency-control`: Assigned MCP surface, delegated authority, concurrent operation and shift changes.
- `operations-observer`: Read-only human review of what operators and participants could know over time.
- `endurance-campaigns`: Seeded mission families, objectives, sustained-service accounting and autonomy cutoff.
- `campaign-evaluation`: Feasibility labels, release gates, matched experiments, cost and failure attribution.

### Modified Capabilities

None. This is the project's first OpenSpec change. `MISSION_OPERATIONS.md` describes the existing baseline; it is not a change to archive or rewrite.

## Impact

Build on the existing TypeScript flight kernel (`sim/`), role-aware telemetry and orders (`ops/`), stdio MCP entry point, SQLite ledger, study tooling and local browser surface. Endurance introduces opt-in storage, protocols, campaign fixtures, benchmarks and observer views. Existing saves must not require conversion. No hosted service, model subscription, browser or network is required to run the simulator, deterministic witnesses or replay. Live model studies require an isolated, metered host.
