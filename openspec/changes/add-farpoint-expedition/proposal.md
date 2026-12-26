# Proposal

## Why

Endurance demonstrates that an agency can operate a supplied network; it does not establish whether a fresh controller can discover where to go, build that network from a home economy and leave a viable institution behind. **Farpoint: Expedition** makes that distinction testable over restricted MCP, without requiring a human pilot or a browser.

## What Changes

> Farpoint is a persistent, physically grounded and partially observable spacefaring civilization simulator designed to investigate whether autonomous agents can discover, engineer, establish, operate and sustain complex technological organizations under uncertainty, resource constraints and changing environmental conditions.
>
> Its purpose is not merely to determine whether an agent can complete a mission, but whether it can develop the knowledge, machinery, infrastructure, procedures and institutions necessary to continue completing missions without continuous external assistance.

- Add an opt-in campaign ruleset. Keep the same serials, resources, evidence and clock from drawings and fabrication through player-controlled ascent, commerce, settlement, repair, salvage and retirement. Commercial insertion remains a priced alternative, not proof of an agency launch.
- Generate physically screened planetary systems. Let reconnaissance, experiments and flight tests change decisions and enable improvements without revealing physical truth or prescribing a destination.
- Make workforce, local production, contracts, funding and independent organizations contend for finite capacity. Let outages propagate through actual dependencies; do not script a disaster chain or choose a rescue for the agency.
- Let agents author, demonstrate, qualify, instrument and withdraw bounded controllers for flight, servicing and local operations. Keep people, equipment and software accountable across changes of command.
- Evaluate ten focused challenges and **The First Thousand Days**: begin without off-world assets, replace the founding controller, then withdraw ground intervention. Require operating infrastructure and evidence of renewed capability, not stockpiles on a date.
- Compare independent pilots against idle and a competent deterministic agency under sealed conditions. Give humans a read-only, time-aware incident investigator, not a second control channel.

## Capabilities

### New Capabilities

- `expedition-world`: unified assignments, causal time, evidence boundaries and replay across operational scales.
- `planetary-systems`: generated celestial architectures, environmental fields and validity screens.
- `survey-intelligence`: reconnaissance, uncertain estimates and navigable knowledge.
- `vehicle-fabrication`: engineering graphs, serial manufacture, assembly, modification and salvage.
- `launch-and-recovery`: pad operations, commercial lift, finite flight and reusable hardware.
- `settlement-workforce`: inhabitants, staffing, welfare, training and changing demand.
- `trade-and-institutions`: local markets, independent counterparties, contracts and financial risk.
- `supply-network`: interdependent service, recovery, substitution and contraction.
- `fleet-automation`: bounded local policies, operating envelopes and qualification evidence.
- `technology-development`: experiment-backed technology, adoption costs and field validation.
- `incident-investigation`: role-specific visualization, causal records and paired review.
- `expedition-challenges`: ten focused challenges and their positive and adverse controls.
- `civilization-continuity`: the thousand-day charter, cold succession and autonomous sustainability test.
- `agency-experiments`: strategy comparisons, independent pilots, metering and inference limits.

### Modified Capabilities

None. There are no published main specs yet. These additive contracts build on the implemented `add-farpoint-endurance` baseline, not amendments to its unarchived deltas. Its nine families and prior assignments retain their original rules.

## Impact

Extends the Node 24 TypeScript flight kernel (`sim/`), campaign services and SQLite history (`ops/endurance/`), assigned `mcp.ts` server, operator CLI, study runner, observer (`web/`) and test fixtures. Preserve classic flights, the 27-scenario baseline, Darkstar, Mission Operations, Endurance saves, scores and replay. No automatic migration, new required online service, unrestricted script execution, photorealistic client, full flexible-body solver or person-by-person economy. A model host is required only for actual independent trials. Planning does not authorize paid runs or disclosure of private data.
