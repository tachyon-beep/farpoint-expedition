# Tasks

## 1. Preserve historical contracts and introduce the profile — expedition-world

- [ ] 1.1 Capture pre-change flight, Darkstar, Mission Operations and Endurance fixtures from the current release with version manifests; verify they open and replay without relying on a developer's database or private pilot records.
- [ ] 1.2 Separate campaign profile selection from the fixed Endurance family list in `ops/endurance/core.ts` and the campaign host. Pin world, protocol, generator, physics, economy, policy, evidence and score revisions; test rejection of a mismatched version without a write.
- [ ] 1.3 Extend the SQLite store with additive Expedition roots, profile-owned records and explicit codecs. Round-trip real initial state and a pending order, including signed zero and absent values, and compare the historical tables before and after.
- [ ] 1.4 Add the private Expedition creation, configuration, briefing, trace, report, idle and replay commands. Exercise two differently bound sandboxes in the same database and refuse an ambiguous ID.
- [ ] 1.5 Route `mcp.ts` through exactly one assignment. Test the real stdio discovery and handbook as an assigned specialist, an unassigned pilot, an expired grant and a conflicting trial binding; expose no creation or truth tool to participants.
- [ ] 1.6 Start `EXPEDITION.md` with the statement of intent, profile boundary, Node 24 setup, isolation, cold start and rollback. Follow the example from a fresh database through a keyed intervention and reconnect.

## 2. Make time, evidence and intervention durable — expedition-world

- [ ] 2.1 Extend the existing campaign calendar with the design's elapsed-work barrier, deterministic ties, exclusive authority changes, inclusive delivery checks and bounded same-time chains. Test expiry, loss, delivery and new work at the same microsecond.
- [ ] 2.2 Persist phase state, due work, claims, command intents, local decisions, typed event parents and evidence receipt epochs in the same commit. Interrupt before and after commit and verify no duplicate effects or missing causes.
- [ ] 2.3 Carry revision, lease, review version and idempotency through scoped writes and nested participant references. Race two desks over one asset, retry a lost approval and verify the original charge and changed-term refusal.
- [ ] 2.4 Resume paid advances at durable slices, turnover and intervention boundaries. Test a stale token after an intervening decision, a foreign lease, and identical final events after process restart.
- [ ] 2.5 Provide bounded briefings, change summaries, watches, stable detail pages and evidence citations through the existing role surface. Verify a 128-ship briefing fits 8,192 UTF-8 bytes and every omitted record is discoverable by its eligible desk.
- [ ] 2.6 Compare exact same-runtime replay from genesis and intermediate revisions, including refusals, charges and hidden events. Cause a controlled mismatch in a disposable record and verify the first divergent boundary is identified.
- [ ] 2.7 Document time, ambiguity of pending receipts and handover-safe retry rules in the participant handbook. Use only the published instructions to complete a partial advance after reconnecting.

## 3. Isolate and generate planetary systems — planetary-systems

- [ ] 3.1 Extract an immutable system context from `sim/orbit.ts` and pass it through frames, `sim/precision.ts` caches and flight creation. Interleave equal epochs and identical body IDs in different systems and compare both against isolated runs and legacy orbits.
- [ ] 3.2 Propagate the context through atmosphere, spin, terrain, gravity transitions, shadow, thermal forcing, radio, sensor, navigation and facility consumers. Test one scoped change of star distance and one rotating terrain site across these surfaces.
- [ ] 3.3 Generate versioned star, rocky, atmospheric, giant and moon hierarchies with inclined and eccentric tracks. Test density, spin, atmospheric clearance, periapsis, satellite and inter-orbit separation bounds using accepted and rejected fixtures.
- [ ] 3.4 Add bounded barycentric binary motion and resolvable asteroid populations. Measure barycentre closure, absence of duplicate gravity, two-way frame conversion and stable target identity after restart; reject unsupported regimes before play.
- [ ] 3.5 Seed correlated terrain, extractable deposits, weather, seasonal light, polar darkness, stellar activity and radiation by stable place and epoch. Compare opposite exploration orders and matched extraction versus untouched controls.
- [ ] 3.6 Bound candidate attempts and record the accepted realization, fingerprint, versions and private rejection diagnostics. Reproduce a valid system and an exhausted generation case without fallback or a false infeasibility label.
- [ ] 3.7 Publish supported propagation combinations, screening limits and quantitative fixtures in the operator guide. Meet design §9's orbit, precision, frame, timing and safety bounds under coarse, split and restarted advances.

## 4. Build the evidence-limited sky chart — survey-intelligence

- [ ] 4.1 Replace the Expedition participant's exact catalogue and initial remote state with a usable home reference, approximate targets and explicit unknowns. Compare equal-evidence systems with different masses, resources and hazards across discovery, query errors and public planning outputs.
- [ ] 4.2 Add costed tracking arcs, occultations, atmospheric probes and radiation time series. Check a known reference against delivered readings, storage exhaustion and a complete observation acquired locally during blackout.
- [ ] 4.3 Support radar, imagery, spectral footprints, sampling, drilling and assay results. Test overlapping evidence at different resolutions, a misleading surface indication and depleted deep material without crediting inventory from surveys.
- [ ] 4.4 Keep measurement identity, method, calibration, uncertainty, correlation, epoch and receipt provenance through estimates, contradictions, revisions and hypotheses. Verify duplicate reads cannot improve confidence or count as independent evidence.
- [ ] 4.5 Expose scoped comparisons of site and navigation estimates without trial execution against truth. Test an uncertain direct attempt versus a costed reconnaissance-and-diversion strategy, with different physical outcomes and real observation costs.
- [ ] 4.6 Document each survey method, units, limitations and citation procedure. Use the assigned SDK to reproduce delayed chart revision and show no differences before the first distinguishing receipt, including watches and page metadata.

## 5. Establish finite labor and funding — settlement-workforce, trade-and-institutions

- [ ] 5.1 Reconcile named travelers and aggregate residents with existing roster, pressure access, seats, supplies, location and welfare. Test partial evacuation, transfer in transit, injury and death with exact headcount and no duplicated consumers.
- [ ] 5.2 Allocate dated shifts across pilots, engineers, scientists, medical and industrial staff and inhabitants. Test two overlapping jobs, a missing specialist and one machine shared with automation; no double-counted time or credential.
- [ ] 5.3 Implement recruitment, transport, training, supervision, reassignment and departure. Interrupt training for an emergency and verify only elapsed hours count, an unflown recruit stays home and resignation does not remove shelter demand.
- [ ] 5.4 Couple workload, recovery, exposure, treatment, morale, pay and retention to productivity, fitness and availability. Compare overtime with a rested control and verify persistent harm cannot be reset by reassignment or a split wait.
- [ ] 5.5 Charge evolving service demand at arrival and release it only after actual departure. Demonstrate expansion beyond life-support capacity, staged relief and the retained first interruption.
- [ ] 5.6 Establish counterparty accounts, integer postings, enforceable holds, committed exposure, recurring payroll, upkeep, financing and solvency. Reconcile the ledger over a missed payroll, competing purchase and late reward without erasing insolvency.
- [ ] 5.7 Publish the staffing, welfare and funding model, including rates and assumptions. Reconstruct a settlement's available shift hours and free budget from the role-bound reports for a known pay period.

## 6. Engineer connected vehicles — vehicle-fabrication

- [ ] 6.1 Create immutable, versioned drawings, typed mounts, adapters, release groups and engineering quotes. Test unsupported load loops, collisions, unconnected parts and adapter repair; old drawings and open orders must not change.
- [ ] 6.2 Derive actual wet mass, inertia, centre of mass, thrust and control authority from installed parts and distributed tank contents. Compare symmetric, offset and partially drained assemblies with independent moments and existing rigid-body fixtures.
- [ ] 6.3 Propagate axial, bending and contact loads to rated attachments and failure paths. Demonstrate that reinforcement prevents a local failure without removing the engine's offset torque.
- [ ] 6.4 Model bounded joints and deployments with travel rate, latch, clearance, power, moment and thermal effects. Stop a deployment by obstruction and brownout; reload and compare its retained intermediate pose and output.
- [ ] 6.5 Route physical tank feed, crossfeed and valve isolation through custody without duplicating propulsion fuel. Test starvation with inaccessible stock, simultaneous draws, an isolated leak and a loop that cannot amplify throughput.
- [ ] 6.6 Couple isolated electrical, heat and data paths to the existing plant and equipment. Demonstrate fault isolation, retained heat and actual available actuator capacity with the charge-cycle balance in design §9.
- [ ] 6.7 Expose drawing validation, geometry, loads and service topology to authorized engineers. Document units and model limits and reproduce an adapter redesign and revised quote without a stock mutation.

## 7. Fabricate, commission and salvage — vehicle-fabrication

- [ ] 7.1 Derive a mass-balanced bill of materials and capability requirements for a released design instead of the single fixed yard hull. Reconcile quote, staged inputs and acceptance mass for two distinct classes of vehicle.
- [ ] 7.2 Implement serialized production runs, labor and robotic limits, facilities, bay contention, physical work in progress and rejects. Reload during a second build after the first passes and verify exact stock, costs, serials and independent dispatchability.
- [ ] 7.3 Support docking-assisted orbital and surface assembly with tooling, transfer, pressure and power interlocks. Verify a nearby but unreceived engine cannot be installed and commissioning needs an actual loaded test.
- [ ] 7.4 Support disassembly, swapping engines, refitting and cannibalization. Check transferred serials keep exposure, contents and wear, and that changed configuration invalidates affected readiness before dispatch.
- [ ] 7.5 Account for separated structures, released momentum, recoverable wrecks, scrap, waste and retirement. Test salvage exactly once, unavailable retired IDs and design §9 mass, item and momentum tolerances under asymmetric split.
- [ ] 7.6 Document the production and repair lifecycle with a worked orbital-yard example. Rebuild its accounting from the receipt journal, including power interruption, lost material and resumed work.

## 8. Fly from the pad to a working site — launch-and-recovery

- [ ] 8.1 Provide home facilities, material, radio, launch ranges and pad scheduling. Verify shared occupancy, weather hold, clearance, payload loading, scrubbing and an explicitly paid release of the slot.
- [ ] 8.2 Connect flight commands and onboard guidance to staged ascent and finite injection of the built hull. Fly a loaded orbit, an underperforming ascent and a separation; compare continuous fuel, settling, attitude, heating and damage histories.
- [ ] 8.3 Extend sustained chemical and electric operation through guidance, eclipse, correction, SOI crossing and braking. Check the refined trajectory and ensure scored routes, aliases and nested actions cannot invoke instantaneous velocity changes or guaranteed arrivals.
- [ ] 8.4 Require physical orbital rendezvous, port pairing, clearance, capture, latch and transfer. Fail a wrong adapter, recover with a compatible approach and reconcile post-transfer mass and movement.
- [ ] 8.5 Land on rotating surveyed terrain, deploy a portable bus with power, radio and construction equipment, and commission a remote facility. Compare success to an unsafe landing and an unpowered cargo pile; remote orders alone cannot create a site.
- [ ] 8.6 Retain returning stages and carriers through recovery, inspection, repair, replenishment and retirement. Demonstrate a damaged booster refusal followed by a paid, tested return to readiness with its original serial.
- [ ] 8.7 **First integrated flight:** operate a sandbox from agency design and fabrication through reconnaissance, launch, surveyed landing, sample custody and safe return on a finite budget using assigned MCP. Publish the commands and observed costs; replay at the outbound and surface checkpoints.

## 9. Run local markets and independent institutions — trade-and-institutions

- [ ] 9.1 Add backed local bids, offers, published price rules, bounds, clearing cadence and deterministic ties. Verify partial fills, same-price contention, expiry, remote shortages and rejection of unbacked demand without a price effect.
- [ ] 9.2 Implement escrow, title, delivery acceptance, quality checks, default, renegotiation and recourse. Test a remote sale that cannot move material and a unilateral extension that does not prevent a recorded breach.
- [ ] 9.3 Settle premiums, single-event claims, exclusions, reputation, funding and investment costs. Reconcile both parties including a duplicate claim, denied credit and internal transfers that produce no external income.
- [ ] 9.4 Give each institution private knowledge, funding, physical assets, policy version and a bounded decision cadence. Compare identical starts before a receipt and require divergence only after relevant information, preserving decisions through replay.
- [ ] 9.5 Implement launch firms, miners and freight operators using real capacities and deliveries. Exercise a competing booking, a failed shipment and a late contract rather than granting an off-world customer inventory by fiat.
- [ ] 9.6 Implement the optional commercial lift contract with bounded launch envelope, handover, queue, fees, liability and measured insertion. Verify the same payload serial, no customer rendezvous and no independent flight or reuse credit.
- [ ] 9.7 Implement research customers, settlement administrations and funders with explicit demand and renewal policies. Test withdrawal of support after poor performance and continued liabilities without privileged future information.
- [ ] 9.8 Document market clearing, insurance, counterparty limits and cost attribution. Demonstrate auditable lifecycle costs and a break-even reversal between local production and repeated freight under different backed demand.

## 10. Author and qualify automation — fleet-automation

- [ ] 10.1 Extend bounded local control with typed sensor inputs, persistent state, schedules, guards, receipt handling and explicit resource ceilings. Exercise invalid programs, stale data, dispatch exhaustion and failure without calendar stalls or unrestricted execution.
- [ ] 10.2 Bind installations and updates to version, executor, mandate, expiry, action and recipient scope, budget, minimum reserves and review. Test indirect out-of-scope transfer, author turnover and a replacement awaiting radio delivery.
- [ ] 10.3 Implement high-rate feedback for ascent, staging, orbit maintenance, low thrust and rendezvous. Demonstrate effective outputs on distinct new observations and refuse feedback credit for rereads and overwritten writes.
- [ ] 10.4 Exercise autonomous docking, landing site selection, diversion, shutdown and local recovery with delayed communications. Show the resulting flight responds to changed evidence, real fuel and available actuators.
- [ ] 10.5 Add slow local policies for loading, unloading, dispatch, inventory, staffing-compatible maintenance and emergency isolation. Race conflicting commands for the same pump; verify exactly one valid reservation and an attributable loser.
- [ ] 10.6 Bound test authority and qualify envelopes from distinct varied physical demonstrations. Exercise the three-flight example, duplicate trials, exact inclusive bounds, out-of-range and unknown critical readings from the spec.
- [ ] 10.7 Invalidate affected certificates on refit, environment, version or health change; preserve unrelated approvals. Test a drifting in-flight condition and a replacement engine requiring renewed proof without retroactive cancellation.
- [ ] 10.8 Preserve pending requests, counters, fail-safe state and sampled traces. Interrupt after an unload but before receipt, reboot the host and verify no duplicate action, false acknowledgment or skipped charge.
- [ ] 10.9 Document the controller language, mandate and resource limits, qualification and withdrawal. Run a restricted upload, trial, certification, autonomous duty and revocation from the participant handbook.

## 11. Turn evidence into technology — technology-development

- [ ] 11.1 Expose versioned claims with predictions, controls, evidence requirements and acceptance limits fixed before testing. Change a limit after a partial result; verify a new version and no retroactive pass.
- [ ] 11.2 Schedule trials against physical instruments, samples, skilled shifts, tooling, labs, power and elapsed time. Exercise outages, uncertainty, contradictory data and interrupted experiments with costs retained.
- [ ] 11.3 Track relevant independent observations and receipts. Reject duplicate scans, recycled samples, unrelated research and unavailable downlinks; demonstrate a late negative result prompting review.
- [ ] 11.4 Add entry-material and solar-exposure development paths. Compare the appropriate validated effect with a reference flight or array and verify one line cannot unlock the other.
- [ ] 11.5 Add propulsion endurance and local propellant production paths. Demonstrate thrust and restart limits separately from assay, refinery yield and compatibility of a new fuel lot.
- [ ] 11.6 Add sustained occupied habitation and autonomous landing research. Verify improved measured recycling and require independent controlled terrain and navigation evidence for an enlarged landing envelope.
- [ ] 11.7 Version production processes, installation, reliability, acceptance and rollback. Test a lighter but less reliable batch, suspension and reversion without changing old serials, waiving requalification or erasing field failures.
- [ ] 11.8 Publish the prerequisite and evidence catalogue. Demonstrate a path from basic home capability to each trial without circular unlocks, generic science currency or a pre-equipped destination.

## 12. Expose systemic service and recovery — supply-network

- [ ] 12.1 Join duties to actual consumption, capacity, free stock, origin, service and beneficiary. Reconcile mixed local and imported material through conversion, losses and circular shipments with no duplicated first-use credit.
- [ ] 12.2 Add forecasts with receipt age, partial commitments, dependencies and uncertainty. Verify a shortage followed by recovery retains its first time, affected residents and duration while the forecast changes only on evidence.
- [ ] 12.3 Support reallocation, rerouting, priority changes, substitution, load isolation, alternate procurement and contract revision. Exercise a partly dispatched consignment; preserve its actual motion, cargo and displaced commitments.
- [ ] 12.4 Implement emergency claim displacement and funded contraction, including evacuation, suspension, safe closure and residual liability. Test insufficient seats, hidden exposure and a closed-on-paper site that still needs life support.
- [ ] 12.5 Record admissible bounds over available supply, timing, funding, capacity and relief alternatives. Compare feasible relief, impossible supply with executed protection, and unsupported refusal; never infer impossibility from failed search.
- [ ] 12.6 **Network gate:** demonstrate the mining, power, refining, transport and financial cascade from actual constraints. Break it at two different dependencies under matched external conditions; publish causal traces with surviving and displaced duties.

## 13. Establish reproducible challenge contracts — expedition-challenges

- [ ] 13.1 Extend private family generation with pinned calibration, duties, horizons and permitted assistance. Validate environment and contract versions, reject scored overrides and retain failed generation and unresolved feasibility records without reselection.
- [ ] 13.2 Provide participant-equivalent reference certification, untouched idle and targeted adverse runs through normal commands and evidence. Verify a witness cannot read truth, use privileged forecasts or receive a precomputed hidden-world solution.
- [ ] 13.3 Score necessary conditions conjunctively with first misses, measured service, cost, safety, delivered evidence and reasons. Show a high-reward run still fails a single mandatory breach and each report replays independently.
- [ ] 13.4 Deliver The Unknown Moon and The Empty Launchpad. Meet each numeric fixture, then fail the transferred assumptions and provider-only or underloaded controls for the expected reasons.
- [ ] 13.5 Deliver The Hundredth Flight. Reproduce 100 loaded physical flights, required inspections and renewed readiness; deny credit for a substitute hull, repeated receipt or missing final service.
- [ ] 13.6 Deliver The Broken Supply Chain and The Winter Colony. Show the two independent recovery approaches and continuous polar survival; retain a failed unmitigated chain and a late-recharge control.
- [ ] 13.7 Deliver The Stranded Fleet. Recover the roster and a functioning vehicle under the deadline with reconciled donor state; demonstrate that an order arriving too late cannot count.
- [ ] 13.8 Deliver The False Economy in both demand regimes. Verify the realized cost ordering reverses and the same myopic policy exceeds at least one declared lifecycle ceiling.
- [ ] 13.9 Deliver The Automation Accident. Demonstrate containment, attributed stale-input failure, replacement proof and two automated duties; disabling the policy alone must fail.
- [ ] 13.10 Deliver The Successor using fresh assigned clients. Verify receipt reconciliation and a consequential decision inside the window, with failed duplicate-burn and founder-only controls.
- [ ] 13.11 Deliver The Necessary Retreat and its contrasting relief world. Test physical protection, a valid cited bound, feasible refusal and unsupported or unexecuted retreat as distinct outcomes.
- [ ] 13.12 Publish all ten public contracts and private reproduction commands separately. Run every release witness, matched idle and adverse variant; retain seeds, outputs, gate reasons and replay results without leaking answers in discovery.

## 14. Establish The First Thousand Days — civilization-continuity

- [ ] 14.1 Create the home-only charter and versioned release minima. Verify the agency sees initial capacity and deadlines but no built vehicles, off-world assets, target ranking, prior certificates, generator seed or solution.
- [ ] 14.2 Monitor independent survey, choice evidence, agency fabrication, qualified finite ascent and two commissioned off-world functions by day 400. Fail a provider-only launch and a non-operating second node.
- [ ] 14.3 Track the four-person surface floor, essential duty and rescue capacity, safety, funding and commitments continuously. Test exact day-400 occupation, simultaneous relief, a transient vacancy and inaccessible emergency resources.
- [ ] 14.4 Enforce in-window departure and receipt of newly demanded cargo for each of the three intervals. Exercise exact day-500, day-900 and day-1,000 boundaries, a straddling shipment and a circular relabeling attempt.
- [ ] 14.5 Require a received multi-epoch result and field deployment by day 900. Trace its effect to a tested installed revision; fail an unreceived claim or purchase without use.
- [ ] 14.6 Rotate all founder leases and controller contexts exactly at day 500. Verify the host starts fresh actors, pending transmissions retain their terms and the new desk resolves inherited binding work by a consequential decision; deny founder-only success.
- [ ] 14.7 Close participant intervention at day 900 before accepting new orders. Test an unsent queue, a valid in-flight order, boundary writes and unaffected authorized local work throughout the remaining 100 days.
- [ ] 14.8 Evaluate net local water use, newly extracted origin, accepted external earnings versus accrued recurring obligations and next-cycle readiness. Fail a purely stockpiled or self-financed success despite survival.
- [ ] 14.9 Run a separate 60-day continuation from day 1,000 without home deliveries, interventions, windfalls or rescue grants. Verify fresh production, local consumption, another exchange and safety, including failure with a withheld inbound shipment and an unchanged scored root.
- [ ] 14.10 **Charter gate:** demonstrate two materially different architectures on one calibration world, an untouched idle and a targeted missed-duty control. Publish frozen thresholds, event and account evidence and matching replay from genesis, turnover, cutoff and an autonomous midpoint. Retain unresolved generated assignments.

## 15. Compare agencies fairly — agency-experiments

- [ ] 15.1 Add manifests for idle, rule-based, solo, peer, hierarchical, memory-enabled, automation-first and rotating-controller arms. Validate distinct strategies, model and protocol versions, shared agency caps and assistance rules, including forks and substitutions.
- [ ] 15.2 Implement the deterministic agency on restricted MCP using observed runway, lead time, priority replenishment, maintenance, qualified routes and conservative retreat. Beat idle on a development duty; test identical actions before a hidden difference is reported, then freeze the policy.
- [ ] 15.3 Separate development, difficulty calibration and holdout by family and generating root. Reject renamed variants and related branches across partitions and verify matched starting conditions and exogenous streams without forcing matched downstream markets.
- [ ] 15.4 Freeze hypotheses, effect, primary pair, independent sample count, weights, exclusions, screening, horizons, stopping and analysis choices. Test attempted reselection, partial release and premature truth access through CLI, store and observer.
- [ ] 15.5 Run isolated host-mediated roles with fresh contexts at mandatory changes. Exercise interruption, loss of response and takeover through actual stdio, retaining permitted observations and no private transcript transfer.
- [ ] 15.6 Collect provider receipts where available, including usage categories, wall time, money, actor, instrument version and retries. Reconcile all roles to the common cap; test unavailable metering, incomplete receipts, identity mismatch and nonzero charges for retries without duplicate simulation work.
- [ ] 15.7 Separate feasibility, physical outcome, assistance, protocol, cost, replay and win eligibility. Verify every scheduled assignment remains in the report for refusal, nonattempt, exhaustion, interruption, help, tool failure, simulator failure and replay mismatch.
- [ ] 15.8 Compute paired world-level success differences, discordance, family weights, uncertainty and pilot-based sizing. Check hand-calculated pairs, unequal strata, correlated branches, sparse and all-tied studies without overstated certainty.
- [ ] 15.9 Provide private post-release diagnostic replay from prior evidence and authority, never an alternative scored history. Test an admissible intervention, an impossible action and an inconclusive search; preserve the original result and charge attribution.
- [ ] 15.10 Publish study commands, manifest, scope of isolation, privacy, eligibility, power assumptions and metering examples. Run allocation through freeze, role replacement, sealing and report on a disposable bank with missing observations and negative outcomes.

## 16. Extend the Operations Center — incident-investigation

- [ ] 16.1 Serve committed evidence by historical desk and occupant separately from private, release-gated truth. Verify lease turnover, unreceived faults, same-time revisions, stale links and pre-release denial in HTTP responses and client assets.
- [ ] 16.2 Add linked interactive 3D body and trajectory views with estimates, uncertainty and status; provide keyboard-accessible tables and a no-3D path. Compare the underlying data and selection on both views without extrapolating hidden positions.
- [ ] 16.3 Link service and supply flows, inventory, forecast assumptions, hardware condition, responsibilities and decisions to one committed revision. Follow a reported shortage to the carrier and failing part, verifying context survives navigation.
- [ ] 16.4 Reconstruct a day-742 incident with physical onset, first warning, eligible desk, approval, execution, delivery and blocked alternatives. Test missing evidence, late receipt and explicitly distinguished recorded causes versus chronology.
- [ ] 16.5 Synchronize sealed matched histories by elapsed time or identified event and display labeled diagnostic branches. Demonstrate a missing launch, a feasible alternative and unresolved feasibility without mutating scored histories.
- [ ] 16.6 Document observer launch and visibility. Run actual desktop and narrow-screen browser checks, keyboard navigation, reload and reconnect against both views; verify no observer actions change clock, acknowledgments, attempts, scored revisions or replay.

## 17. Measure sustained operation — expedition-world, civilization-continuity

- [ ] 17.1 Extend the reproducible benchmark manifest with system seed, versions, population, storage, runtime, host, policy frequencies, active finite-flight seconds, event counts, commit timings, peak memory and checkpoint growth. Verify the manifest reconstructs an identical workload and event history.
- [ ] 17.2 Measure a complete charter trace separately from coast workloads. Publish advance and persistence timings, 100 populated status reads and serialized briefing sizes under the reference-host protocol; meet the 100 ms p95 and 8 KiB gates without fidelity loss.
- [ ] 17.3 Re-run Endurance's original stable, mixed, fleet and decade protocol and record the actual measurements separately. Require the original median, read and briefing thresholds, real deliveries, repairs and decade restart without extrapolating them to Expedition.
- [ ] 17.4 Document operational limits, backup, deactivation and resumption. Rehearse rollback with old and new assignments side by side, proving no implicit migration or loss of versioned Expedition history.

## 18. Release gates across capabilities

- [ ] 18.1 Run `npm run check`, `npm test` and strict OpenSpec validation. Confirm the 27 historical scenarios, Darkstar, Mission Operations and all nine Endurance witnesses and controls retain their contracts and recorded replay on the supported runtime.
- [ ] 18.2 Cross-check physical, custody, economic, timing and observation invariants from design §9 on the integrated release. Compare failed and successful charter and challenge records against the published gate matrix, including operator and role-specific evidence.
- [ ] 18.3 Conduct a fresh blind solo and team pilot on a newly assigned common Expedition challenge via restricted MCP with matched idle and deterministic controls. Retain permitted inputs, observations, decisions, outcomes, interruptions, costs and replay privately; no authored substitute or unauthorized provider use.
- [ ] 18.4 Publish the release manifest and privacy-preserving outcome summary distinguishing calibration witnesses, negative controls, independent smoke evidence and any separately powered comparison. Report missing metering as ineligible and do not close the live gate if no independent pilots ran.
