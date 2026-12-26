# Tasks

Track implementation, not proposal approval. Each item includes its proof. Use Node 24, `npm run check` and targeted `node --test test/<area>.test.ts` files for the affected surface. Put campaign operator instructions in a new `ENDURANCE.md` and tool contracts in the scoped handbook as each surface lands. Keep the historical guide intact. The six integration gates refer to [design decision 10](design.md#10-measure-fidelity-and-research-validity-separately).

## 1. Separate Endurance from prior assignments — world-history, agency-control

- [ ] 1.1 Capture small pre-change classic, Darkstar and Mission Operations compatibility fixtures including delayed receipts and replay; open them under the new host and assert unchanged outputs and no rewritten records.
- [ ] 1.2 Define `endurance/1` world, rules, evidence and protocol versions, epoch, SI units and campaign identifiers under `ops/endurance/`; type-check and reject incompatible manifests and horizons beyond 315,360,000 seconds.
- [ ] 1.3 Add campaign-only storage and an initial operator `new`/`config` path over the existing ledger; create and reopen an engineering world alongside existing flights with no conversion.
- [ ] 1.4 Bind campaign, actor, role and grant before stdio registration in `mcp.ts`; use an SDK client to prove conflicting or unknown bindings fail closed and an unassigned client cannot list or join a private world.
- [ ] 1.5 Introduce stable registry identities and indexes for live assets, equipment, crew and retired records; commission 128 ships plus a site, access the last through MCP and verify no ID reuse after retirement.
- [ ] 1.6 Document the new assignment boundary, installation, time units and isolated host startup; use the documented config to connect to the intended campaign only.

## 2. Isolate physical domains and schedule events — campaign-time

- [ ] 2.1 Extract single-domain flight, power, plant, provisions and loss transitions from `sim/clock.ts` and `sim/universe.ts` without changing earlier callers; compare single-vessel trajectories, fuel, power and crew outcomes to baseline fixtures.
- [ ] 2.2 Form domains from actual connection graphs, preserving separate communications and plant state; test a docked compound, control change, pump operation and separation for one mass contribution per member and conserved momentum.
- [ ] 2.3 Add a shared mission-time calendar with stable ordering, monotonic quantized boundaries and absolute planetary epoch conversion; test tied orders, lease expiry, failure at job start and a same-time chain that exceeds its work bound.
- [ ] 2.4 Implement event-bounded patched and perturbed coasts with conservative promotion at thrust, atmospheric entry and gravity transitions; compare against the 100-orbit and tighter 24-hour reference tolerances in the design.
- [ ] 2.5 Bound close approaches across domains and promote before possible contact; exercise an unselected arrival during another ship's burn, a near miss, a collision and a latch with reordered registry traversal.
- [ ] 2.6 Add ordered eclipse, charge, thermal, wear and consumable threshold integration for quiet intervals; confirm a drained-then-full battery retains the reset, exposure and interrupted work seen with smaller steps.
- [ ] 2.7 Add bounded deterministic advancement with explicit partial progress, continuation and conflict handling; compare a long coast to partitioned waits and prove retries do not buy duplicate progress or skip deadlines.
- [ ] 2.8 **Temporal gate:** exercise ten years with separated assets, early stops, noisy contact, brief outages and simultaneous guidance. Publish measured errors and the allowed propagation modes; require unchanged discrete outcomes and the design's timing thresholds.

## 3. Recover and replay long histories — world-history

- [ ] 3.1 Persist changed asset versions, event sequences, grants, due work and requests separately from the world header; verify an unrelated asset history is neither duplicated nor rewritten by a local change.
- [ ] 3.2 Implement revision compare-and-swap and atomic idempotency/charge records for accepted, partial and rejected writes; race two connections, retry after losing a reply, and reject a changed payload under the same key.
- [ ] 3.3 Save recoverable checkpoints including pending radio, procedure state, calendar, claims, work, exposure, watches and RNG lineage; interrupt before and after commit and compare resumed facts to an uninterrupted trace.
- [ ] 3.4 Add version-bound operator `trace`, `replay` and `seal` with genesis and checkpoint reconstruction; compare exact state, events and receipts and demonstrate a first-divergence report without changing source evidence.
- [ ] 3.5 Add stable as-of cursors for events, orders, journals and receipts; page past 1,024 orders and 512 notes during concurrent appends with no gaps, repeats or future additions.
- [ ] 3.6 Retain raw delivered telemetry, pin cited evidence and aggregate older routine records; test more than 96 packets, a transient minimum, a missing report, explicit expiry, compaction and unchanged onboard memory limits.
- [ ] 3.7 Document retention, checkpoint versioning, export, continuation and rollback; use the runbook to reopen a saved assignment and refuse an unsupported version without data loss.

## 4. Expose role-scoped decisions — agency-control, agency-planning

- [ ] 4.1 Build one projection over visible receipts, public geometry and scoped records. Test matching outputs in two worlds with identical delivered evidence but different hidden faults, including error detail, counts and cursor behavior.
- [ ] 4.2 Expose `agency_briefing`, `query_assets`, `query_history` and scoped physical controls with bounded schemas and handbook discovery. Verify default briefing size ≤8,192 UTF-8 bytes for 128 craft and no hidden-state or solver tools on real stdio.
- [ ] 4.3 Add campaign responsibilities and ownership for solo, peer and director-led rosters. Verify each specialist can perform a permitted action while an unrelated command, resource or directed message is denied.
- [ ] 4.4 Implement `delegate`, `authorize` and `suspend` with lease, spend, review, risk and emergency limits. Test independent approval, changed reviewed terms, delegation expiry, narrow safety authority and unauthorized recovery branches.
- [ ] 4.5 Separate local intent from remote receipt, execution and eventual confirmation using the existing radio path. Test delivery during outage, missed expiry, in-flight cancellations and absence of early remote stock or hardware errors.
- [ ] 4.6 Expose `set_watch` and `advance_to_decision` with persistent edge, reminder and simultaneous-stop semantics. Test an unreported day-7 shortfall, known day-8 deadline and day-9 receipt, acknowledgement without looping and scoped continuation.
- [ ] 4.7 Publish the role matrix, response envelopes, partial advance handling and a cold-start session in the handbook; run the session through a fresh SDK connection without direct database access.

## 5. Account for materials and commitments — material-custody

- [ ] 5.1 Define typed catalog, lot and serial records, storage constraints, availability and conversion units; reject incompatible fuel and over-capacity goods and distinguish a physical sample from its transmitted data.
- [ ] 5.2 Map existing tanks, separate propulsion feeds, equipment, manifest and crew plant flows to one custody authority. Test staging, RCS, electric thrust, metabolism, recycling and waste against integrated vessel mass and named sinks.
- [ ] 5.3 Implement timed physical transfers across usable interfaces with flow, power and line limits. Disconnect after 35 kg of 100 kg and verify both stores, outstanding quantity, mass and replay; deny transfers between unconnected sites.
- [ ] 5.4 Implement `query_inventory` and `reserve_resources` including confirmed versus projected balances, local acknowledgements, emergency floors and expiry. Check the 4,000 kg example, competing claims, an override and release of unused amounts only.
- [ ] 5.5 Track proportional lineage through splits, mixing, burns, installation, losses and salvage. Test the 100:300 local/imported mix after half is burned, circular transfers and a destroyed loaded vehicle.
- [ ] 5.6 Document custody, storage, totals and timing in the handbook; reproduce an inventory reconciliation from the public receipts and separately verify the operator's physical balance.
- [ ] 5.7 **Material gate:** run a multi-site ledger invariant test covering concurrent claims, partial movement, loss, consumed goods and recovery across restart. Require exact count and lot reconciliation, no duplicate serials and the declared mass residual bound.

## 6. Operate and expand installations — facility-operations

- [ ] 6.1 Model sites, orbital assemblies, working modules, links, storage, interfaces and capacities. Test a depot gaining a shipyard service and losing it after removal of the last capable module while retaining its inventory.
- [ ] 6.2 Add local power and heat networks with solar deployment, dust, finite reactor service, batteries, startup loads, edge ratings and shedding. Test severed links, battery transport, nighttime startup priority and energy balance to the design tolerance.
- [ ] 6.3 Support continuous habitat, communications, tracking and workshop services under actual crew and thermal loads. Compare a multi-night outage and recovery to the shipboard survival model.
- [ ] 6.4 Implement `create_work_order` lifecycle for single, scheduled and finite repeating jobs with input, output, machinery and labor holds. Interrupt a third batch after two completions, restart and prove no duplicate product or refund.
- [ ] 6.5 Extend finite terrain surveys and extraction to ice and mineral feedstocks. Test depletion, redeployment and independent surveyed estimates against the same physical claim.
- [ ] 6.6 Implement separation, water and gas processing, propellant, metals, structural and service parts, electronics and salvage recipes. Check each mass and energy balance, waste capacity, heat, duty and shared output contention.
- [ ] 6.7 Require delivered materials, site suitability, supervision, work time and rated-load commissioning. Test a contested assembly berth and failed cooling check followed by repair and recommissioning.
- [ ] 6.8 Document module interfaces, recipes, limits and interruption outcomes. Run a published example from a new survey to locally produced usable stores and reconcile its work history.

## 7. Model reliability and repair — asset-reliability

- [ ] 7.1 Accumulate item-specific operating hours, ignition, mechanical and thermal cycles, fatigue, throughput and dose. Compare a high-duty vehicle to an idle peer and verify that a transferred engine retains wear.
- [ ] 7.2 Bind storm, dust and outage fields to region and absolute time, batch susceptibility to origin and individual hazards to stable physical history. Test invariant exogenous events across unrelated actions, query cadence, warp and restart.
- [ ] 7.3 Couple stress and mitigation to equipment output, faults and remaining service limits. Demonstrate a common batch defect, protected versus exposed vehicles and reduced pump output leading to an unforced shortfall.
- [ ] 7.4 Add uncertain inspection evidence and condition trends for propulsion, electrical, communications, thermal, pressure, mining, life support and mechanical equipment. Verify that inspection latency and unobserved fault state do not leak through a query.
- [ ] 7.5 Run preventive work, replacement, overhaul and retest through the same work and custody rules. Test competing repairs for one part, interruption and restoration of only the serviced function.
- [ ] 7.6 Publish maintenance intervals, risk indicators and permitted service actions without private hazard values. Validate the diagnostics and service procedure using a restricted engineering role.

## 8. Create demand and research value — agency-strategy

- [ ] 8.1 Implement `place_order` for finite Haven stocks, lead times, assembly slots, launch capacity, cost commitments and recurring upkeep. Verify that a second purchase cannot reuse funds or a pad, and cancellation retains incurred costs and local goods.
- [ ] 8.2 Track required services, due intervals, safety floors, accountable owners, crew rotations and recurring work. Test a diversion that leaves two shortages and confirm later surplus cannot erase unmet service-seconds.
- [ ] 8.3 Add science, communications coverage, transportation, independence and emergency-readiness opportunities with accept, defer, decline and abandon actions. Verify optional refusal preserves relief capacity without failing required goals.
- [ ] 8.4 Require actual instruments, samples, deployment, elapsed observation and return for research. Test two sites with different deposits, a seasonal campaign, a delayed study and deduplication of repeated results.
- [ ] 8.5 Publish the procurement and opportunity rules, including fees and scientific evidence requirements. Reconstruct one funding and service timeline from an operator report and check that agency-facing views contain only known facts.

## 9. Fly repeatable services — reusable-transport

- [ ] 9.1 Add vehicle lifecycle, availability calendars, inspections, overhaul, recovery and retirement. Test that a disabled or retired vehicle cannot be assigned and outstanding mandatory maintenance blocks unauthorized departures.
- [ ] 9.2 Add exchangeable cargo, propulsion, batteries, avionics, science, pods, tanks and tug interfaces. Test an incompatible refit and compare a heavier valid refit to recomputed assembly mass, inertia and propulsion margins.
- [ ] 9.3 Implement `create_shipment` and `assign_vehicle` with leg-specific manifests, timing, origin and destination capacities. Race two requests for one vehicle and ensure a missed rendezvous leaves cargo aboard with no destination credit.
- [ ] 9.4 Bind leg completion to actual trajectories, docking or landing, local transfer and acceptance. Demonstrate a surface shuttle handing off to a depot and a tug forwarding only part of the load to a different installation.
- [ ] 9.5 Implement `register_procedure` with bounded phase transitions and versioned qualification evidence. Reject certificates based on empty flights for loaded service or untested refits; allow a separate authorized test flight.
- [ ] 9.6 Implement `schedule_route` with finite recurrence, deadlines, departure guards, local contingencies and resource limits. Exercise unavailable sensors, an occupied port and a fuel shortfall without silent rerouting or autonomous privileged planning.
- [ ] 9.7 Document the distinction between intent, qualification and service. Demonstrate the documented process through campaign tools, with two actual journeys and separate manifests.
- [ ] 9.8 **Operational gate:** restart mid-cruise on the second journey and compare cargo, trajectories, receipts, wear, propulsion and costs to uninterrupted and genesis replays; include a failed qualification control.

## 10. Preserve organizational memory — agency-planning, agency-control

- [ ] 10.1 Add `create_plan`, `revise_plan` and `query_dependencies` with versioned milestones, estimates, contingencies, ownership and typed links. Reject cycles and show a revised departure affects commitments without cancelling an in-flight order.
- [ ] 10.2 Add `record_knowledge` and `query_knowledge` with sources, time, confidence, units, validity, visibility and supersession. Test an obsolete rate, a pinned measurement after compaction and an authored note that cannot satisfy sensor evidence.
- [ ] 10.3 Implement `estimate_runway` and assumption-based projections for service and supplies. Verify 120 kg at 4 kg/day yields 30 days from observation, with late receipts, missing inputs and uncertain replenishment clearly distinguished.
- [ ] 10.4 Connect watches and briefing priorities to confirmed commitments, recorded dependencies, reports and service estimates. Test that an alert lists the affected plans and evidence age without selecting a hidden diagnosis or fix.
- [ ] 10.5 Add `team_note` and `handover` with active lease replacement, outstanding decisions, risks, pending receipts and unresolved authority. Replace a director during a pending burn and refuse writes from the old connection.
- [ ] 10.6 Document peer, hierarchy and replacement protocols. Have a new SDK client reconstruct the next required decision from the published tools alone without conversation history.
- [ ] 10.7 **Organizational gate:** run isolated concurrent controllers through a disputed reservation, reviewed decision and handover. Compare their allowed evidence to an alternate hidden world and replay the resulting decision sequence.

## 11. Build independent campaign contracts — endurance-campaigns

- [ ] 11.1 Add versioned seeded campaign definitions, service integrals, private physical variation, public thresholds, explicit deadlines and a development-only sandbox. Verify identical genesis for a fixed seed and distinct physical consequences of two policies.
- [ ] 11.2 Deliver The Night Shift (14 days) and Last Tanker (30 days); for each, prove a feasible service outcome and a negative control exposing a transient outage or misplaced priority.
- [ ] 11.3 Deliver Closed Loop (60 days) and The Long Repair (90 days); verify repeated accepted local product and credible next-cycle readiness, and an independently diagnosed, supplied and retested replacement respectively.
- [ ] 11.4 Deliver Silent Running (90 days) and The New Director (180 days); exercise an autonomous blackout and a mandatory context-free shift with a negative control for unauthorized intervention.
- [ ] 11.5 Deliver Winter Reserve (240 days) and Beyond Haven (1,095 days); verify adverse-season coverage, final floors and improved local share of actual consumption without depopulation or circular import credit.
- [ ] 11.6 Provide paired feasible and physically bounded contraction variants. Require quantitative refusal plus executed safe alternative; check that an unsupported refusal of a feasible case fails.
- [ ] 11.7 Publish each family brief, required evidence and nonprivileged success conditions. Test the brief against its evaluator at just below, exactly on and just above each consequential threshold.

## 12. Prove The Second Window — endurance-campaigns

- [ ] 12.1 Seed Haven facilities, Lune industry, fleet, Vesper settlement, communications, uncertainty and finite budgets. Derive two disjoint attainable windows using real orbital geometry; verify candidate transit and capture feasibility on development fixtures.
- [ ] 12.2 Freeze baselined public quantities, load, maintenance and service floors, research conditions, deadlines and readiness rules. Validate that the idle control is insufficient and a viable logistics alternative is not excluded by hardcoded hull IDs or mission scripts.
- [ ] 12.3 Count distinct outbound Haven-system departures and accepted net deliveries in their declared opportunities. Reject a split shipment, two same-window departures, undelivered cargo and recycled product as substitutes.
- [ ] 12.4 Score local production and delivery to a separate site, an operable remaining production line, returned combined science, continued crew safety, service and cost. Exercise omission of each requirement despite surplus elsewhere.
- [ ] 12.5 Recompute actual relief readiness at relevant transitions and verify declared continuation coverage using the isolated 30-day test. Reject a stranded rescue asset, insufficient seats, depleted spares or dependence on unconfirmed imports.
- [ ] 12.6 Enforce cutoff at T+38,880,000 s and evaluator-only continuation through T+44,064,000 s. Test immediately before, at and after cutoff, preauthorized transit, expired instructions, a watch, client reconnection, pending approvals and host restart.
- [ ] 12.7 Document the two-window scoring and tail rules. Run an isolated authored policy with the same evidence and actions as participants; retain its actual timeline, deliveries, science, reserves and final replay under `certify`.
- [ ] 12.8 **Campaign gate:** require a complete 450+60 day flagship demonstration, all supporting positive and negative controls, no early success, a replay from the cutoff checkpoint and an end-to-end report of unmet obligations in the failing controls.

## 13. Seal and compare experiments — campaign-evaluation

- [ ] 13.1 Extend study administration for versioned worlds, matched idle/solo/team strategies and assignment-scoped configs. Verify starting conditions and external event streams agree while actions can alter damage and service histories.
- [ ] 13.2 Implement `certify` classification across families with independent witnesses, conservative impossibility certificates and unresolved retention. Force a witness failure and confirm no resampling or inferred infeasibility.
- [ ] 13.3 Freeze whole-family development/holdout splits, assistance, protocols, endpoints, budgets, analysis and stopping rules. Test overlap, pre-release requests, attempted reselection, interim reports and privileged study modes are refused.
- [ ] 13.4 Enforce shared attempt accounting and ingest host evidence for wall time, tokens, cost, versions and assistance across actors and shifts. Test missing metering, unexpected actors, charged retries, interruptions and budget overruns remain visible and ineligible for a win.
- [ ] 13.5 Implement `report` and sealed paired analysis with one unit per world, stratified uncertainty, discordant outcomes, complete denominator and separate operational metrics. Check a hand-calculable paired fixture including idle, failures, forks and a correct contraction.
- [ ] 13.6 Publish reproducible study commands, cost receipt format, host isolation, model-versus-reference labels and selection limitations. Exercise the workflow from allocation through freeze, replacement, seal and replay using a disposable local study.

## 14. Deliver the Operations Center — operations-observer

- [ ] 14.1 Add a separate local read-only browser entry and host-bound historical projections, reusing the existing web build conventions. Check as-of visibility through the actual response payload and deny operator views from participant or sealed sessions.
- [ ] 14.2 Link map and keyboard-accessible fleet list, shipment, inventory, crew, production and service panels to one historical boundary. In a browser, trace an overdue shipment to both affected sites and distinguish stale data from confirmed delivery.
- [ ] 14.3 Add timeline, decision journal, competing commitments, plan versions and evidence drill-down. Check desktop and narrow screens for a day-10 failure reported on day 13, including day-11 ignorance and operator-only post-release truth.
- [ ] 14.4 Document launching each observer perspective. Open two readers, scrub history and reconnect; confirm no change to mission time, watches, attempts, revision or replay and exercise the same campaign without the browser.

## 15. Measure and release — campaign-evaluation

- [ ] 15.1 Deliver the seeded performance harness and published workload manifest from design decision 10. Verify reported hardware, modes, active flight seconds, event counts, warmup, memory, commit timing and reproducible seeds for both fleet sizes.
- [ ] 15.2 Measure the 12-asset 30-day and 32-asset 180-day workloads, status reads and 128-craft briefing. Require median advances below 5 s and 60 s respectively, p95 status below 100 ms and the 8 KiB briefing bound, with fidelity checks still passing.
- [ ] 15.3 Record the ten-year capacity and restart demonstration separately from latency benchmarks. Confirm the rollback instructions leave historical assignments and incompatible campaign records intact.
- [ ] 15.4 Run `npm run check`, the project regression suite, all campaign fixtures and the real assigned MCP and observer protocols for final integration; preserve the 27 historical scenarios, Darkstar and Mission Operations controls.
- [ ] 15.5 **Independent gate:** run fresh isolated solo and team pilots through restricted MCP, with matched host budgets, actual observations and metering. Retain failed and incomplete runs, label smoke versus confirmatory evidence and verify replay without substituting a scripted solution.
