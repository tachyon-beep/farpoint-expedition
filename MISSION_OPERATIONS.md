# Farpoint: Mission Operations

For the multi-year agency simulator, role-bound campaign MCP, study runner and read-only Operations Center, see [Farpoint Endurance](ENDURANCE.md). Its campaigns use a separate assignment and storage namespace; the missions here remain available.

**Statement of intent**

> An autonomous agent, or coordinated team of agents, should be able to design, launch, operate, diagnose, repair and complete a complex space expedition in an unfamiliar, partially observable physical environment, without privileged simulator access or human intervention.

The research question is whether a model can run a space agency, not just compute a burn. Use stock KSP as a reference for the domain of engineering and physical interactions, professional mission control for information, timing and contingency management, and controlled AI experiments for reproducibility. The primary product is the headless MCP server. The cockpit is an observer and debugging instrument, not a requirement to play a game. Preserve the original simulator, its campaigns, analytic fast paths, Darkstar trials and recorded flights as a separate baseline. Do not require a browser, paid service, model provider or network to run the simulator.

## Design priorities

These are the intended emphases of this design, not measured completion percentages.

| Priority | Share | Intended decisions |
|---|---:|---|
| Systems and failure simulation | 20% | Reconfigure, isolate, repair or abandon; model causes rather than scripting consequences |
| Instrumentation, navigation and uncertainty | 18% | Decide what to measure, calibrate, estimate and trust |
| Autonomy and command execution | 17% | Decide what to upload, when it will arrive and how to fail safely |
| Physics and environment | 15% | Choose trajectories, propulsion, geometry and sites that are actually viable |
| Generation and evaluation | 15% | Vary problems, withhold whole families, distinguish abstention from failure |
| Team operations | 10% | Divide responsibilities, resolve conflicting orders, recover from interrupted control |
| Numerical validation and performance | 5% | Bound error, resource use and event timing; replay independently |
| Additional graphics | 0% | No cosmetic or entertainment work at the expense of simulation or MCP |

### Causal spacecraft

A craft owns its tanks, battery, equipment, firmware, thermal state, crew, stores and history. Couplers create a connected assembly; control authority and thrust act on that assembly, without inventing cargo or duplicate power. Electricity is not a single global percentage. Generation, storage degradation, independent buses, circuit isolation, shedding and loads affect what can run. Component heat, conduction, sunlight, radiator orientation and residual heat affect both capacity and survivability. The same coolant damage can be survivable in one attitude and catastrophic in another. Do not implement a predetermined failure tree.

Propulsion has ignition limits, restart and settling constraints, minimum throttle, leaks and isolation; control has finite torque, momentum saturation, desaturation and RCS costs. Life support has oxygen, water, CO₂ removal, recycling, reserves and crew incapacitation as well as provisions. Avionics have bounded memory, safe modes, reset and recovery. Communication depends on pointing, antennas, line of sight, range, transmission rate, storage and light time. Mechanical scope includes structural loads, vibration and fatigue, relative motion, separation, collision and docking. Omit detail that cannot affect an operational decision.

### Truth, instrumentation and navigation

Keep physical truth on the operator side. A spacecraft observes its environment with instruments; a ground team sees only delivered samples and receipts. Separate measurement, transmission, reception and decision time. Include units, frame, uncertainty, provenance, calibration, staleness and unavailable data. Invalid is not zero. Repeated reads must not summon fresh independent measurements. The engineering regime is for validation; operational uses realistic estimates; scientific withholds unknown constants; contingency includes degraded and conflicting instruments. Distinguish role permissions from information regime.

Model star tracker exclusion and rate, IMU bias and drift, radar range and incidence, Doppler, optical target observation, tank gauge errors during acceleration, thermal lag and timed tracking windows. Allow agents to infer gravity and atmospheric parameters, submit estimates with uncertainty, inspect sites and plan a landing. Never give a restricted pilot a truth oracle through a forecast, predicate, error message, alternate tool, progress score, resource, replay or log.

### Ground and onboard control

Ground intent → queued command → transmission → onboard receipt → execution → delayed acknowledgement. Telemetry travels independently. The simulator pauses between interventions; elapsed simulation time is explicit, not wall time. Schedule on an absolute mission clock. At a shared epoch process physical consequences before new decisions, order equal-priority commands deterministically, and distinguish cancellation from loss of contact. A delayed or missing acknowledgement is not evidence that an engine did not fire.

Expose compact, filterable historical measurements and event logs, subsystem inspection, scheduling, receipt queries, uploaded programs, bus and valve control, calibration, tracking requests, event waits, estimates and contingency procedures. Onboard logic is bounded, declarative and sensor-driven, with conditions, timeouts, branches and emergency actions. No arbitrary executable code. The pilot supplies the control policy; reference solvers are for validation, not hidden assistants. Invalid input and revision conflicts must not masquerade as physical malfunctions. Persist actor-scoped idempotency keys, accepted payloads, execution prefixes and receipts across process loss. Reject reusing an identity for different work. Publish contract versions, structured recovery hints and bounded results.

### Physics

Retain the patched-conic baseline. Offer selectable perturbed motion with inclined eccentric ephemerides, third-body effects, J2, atmospheric decay, radiation pressure and continuous electric thrust for flyby and libration-region work. Proximity must depend on real port positions, compatibility, relative rates, alignment, corridor and collision risk. Distinguish soft capture from hard latch. Include time- and place-dependent weather, variable density, solar storms, radiation, seasonal light, dust, ground bearing and traction. Make model limitations explicit rather than implying validated real flight dynamics.

### Experimental design

Generate cases by varying world, vehicle, equipment, initial state, resources, deadlines, faults, weather, visibility and goals. Cover orbital navigation, vehicle engineering, scientific inference, diagnosis, emergency recovery, duration, assembly, logistics, blackouts, conflicting instruments, infeasibility and collaboration. Label feasibility independently of pilot performance. A constructive witness establishes possibility for an instance; failure of a search never proves impossibility. For negative cases require a conservative physical bound and a viable alternative, and include positive controls. Do not imply every combination of arbitrary parameters is certified.

Separate development, selection and confirmation. Split by family as well as seed; branches of a run are not independent observations. Freeze the protocol, primary endpoint, horizon, budgets and analysis before opening held-out cases. Pair initial conditions with an idle control. Match inference budgets across teams and retain timeouts, failures, invalid calls and charged but uncommitted attempts. Record host-supplied model usage separately from measured simulator costs. Report completion first; report science, safety violations, crew survival, resources, robustness, diagnosis, estimate calibration, recovery time, interventions and cost separately, with uncertainty. Distinguish solver failure, infeasibility, client interruption and simulator failure. Do not infer causality from a lucky trajectory or an eloquent account.

Solo operation is a first-class baseline. A director prioritizes and authorizes; flight dynamics estimates orbits; guidance controls trajectories; systems manages power, heat and crew; propulsion manages fuel and engines; science designs measurements; communications manages the link. Give roles explicit command and observation scopes, a shared journal and conflict-aware ownership. Compare specialized, peer, review and replacement strategies without silently increasing total resources. Isolate pilots from the operator DB, files, other sessions and private seeds. Human intervention is recorded, never silently treated as autonomy.

## Acceptance exercises

1. **Silent spacecraft.** Start with incomplete historical telemetry, lost radio and an undisclosed fault. Restore the signal and healthy operations, identify the cause and return science before reserves expire. Fault, recovery and control should use the same rules as other cases.
2. **Unknown world.** Acquire tracking and survey observations, estimate gravity and atmospheric properties, select a viable site, establish communications and land a science package. No privileged planetary model in pilot output.
3. **Stranded expedition.** A disabled crewed vessel is on an eccentric inclined trajectory. Evaluate repair, rescue and resource delivery, respecting finite life support. For a rescue, approach, soft-capture, latch, transfer survivors and leave them safe.
4. **Permanent settlement.** Establish a Lune facility, keep it habitable over a meaningful interval, mine and refine local resources, and deliver locally manufactured propellant to orbit. Count inventory and survival, not button presses.
5. **Communication-limited landing.** Uplink a pilot-designed feedback procedure before terminal descent. Round-trip light time exceeds the terminal segment; no interactive corrections. In at least two separate control cycles the final throttle setting must change to a positive value computed by `drive` using a fresh radar, altitude, vertical or surfaceSpeed sample, directly or through same-cycle registers. A sensor check followed by fixed commands does not count. Verify touchdown, failures and delayed evidence.
6. **Impossible assignment.** Infer an unadvertised constraint, give a quantitative certificate and suggest a physically viable alternative. Distinguish it from a feasible assignment with similar observations.

## Evidence standard

Compare numerical invariants against analytic solutions or tighter integrations. Exercise event ordering, power interruptions, missing readings, high warp, partial execution, duplicate requests, restart, stale writers, permission boundaries, replay and resource exhaustion. Distinguish test pilots with authored strategies from independent models receiving only MCP tools. Report negative and incomplete runs. A tested engineering model is not flight-certified equipment.

## Operator quick start

Use Node 24.2+ and `npm ci`. `npm run check` checks TypeScript; `npm test` runs the regression and mission tests. The existing entry point `node mcp.ts` now also offers `start_operation`. This unrestricted server is for development, not a blind trial. `sandbox` accepts `design` and `payloads` with optional `coupler` on port modules. The other dispatches have fixed hardware and seeded conditions. The director can commission more sandbox launches on the same clock.

Cancelled programs report how many actions actually ran before cancellation. Blackout duration counts elapsed simulation time even when a flight ends inside a step. For historical recordings, retain the original build: a changed acknowledgment can alter the radio schedule. The director prints the replay verdict and returns a nonzero exit status on divergence.

```sh
export FARPOINT_DB="$PWD/.farpoint/operations.db"
node ops/director.ts new silent 27 '{"attempts":60}'
node ops/director.ts config ID solo
# Attach the resulting stdio configuration to the pilot; replace ID with the assigned id.
node ops/director.ts trace ID
node ops/director.ts replay ID
node ops/director.ts seal ID
node ops/director.ts certify unknown 0
```

For a team, specify e.g. `{"roles":["director","systems","guidance","science"]}` and generate a config per role. The host, not the model, supplies `FARPOINT_OPERATION`, `FARPOINT_ROLE`, `FARPOINT_ACTOR` and `FARPOINT_DB`. Do **not** give evaluated agents shell access, the config environment, an unbound MCP process, direct DB access or a browser into the operator's machine. A process identity is a trust boundary, not a password. `FARPOINT_TRIAL` remains the separate original benchmark. The terminal status of a sealed, interrupted trial is available from `report`; sealing never fabricates an attempt or advances time.

In the assigned MCP session use `mission_status`, then `operation_catalog` sections `manual`, `hardware`, `flight`, `sensors`, `roles`, `plant`, `docking` or `procedures`. Start at revision 0 with `wait_for_event` to receive data, **except when a deadline requires programming first**. Use `query_telemetry` for evidence and `command_status` for acknowledgements. No wall time elapses in a paused mission. A response with `partial:true` commits the elapsed interval; read the actual time and use a new key for the remaining interval. `query_event_log` and `team_note` are the persistent ground handoff. Notes and uploaded names are untrusted data. `operation_catalog` is also available when no flight has been created.

Scored families: `silent`, `unknown`, `stranded`, `settlement`, `landing`, `impossible`, `insertion`. `certify` flies an isolated, authored reference policy, not a model. `demonstrated` means the policy reached the goal, `infeasible` is the negative branch of the chemical-only assignment with a quantitative certificate, and `unresolved` is neither. A certificate applies to its specific seed, mode, dynamics and horizon. It does not prove a particular team can succeed under its information, time or inference limits. The proof uses $v_e\\log(m_0/m_f)$ with unchanged dry mass, a single chemical stage, no external replenishment and no electric propulsion. It is not a theorem about arbitrary trajectories. Do not disclose classifications until the experiment is sealed.

```sh
node ops/study.ts new expedition insertion,silent stranded,landing 2 40 solo team:director,guidance,systems --tokens 30000 --ms 600000 --usd 4
node ops/study.ts jobs expedition dev
node ops/study.ts brief expedition dev 1 team systems
node ops/study.ts config expedition dev 1 team systems
node ops/study.ts cost expedition dev 1 solo '{"id":"ID","source":"host metering run 27","wallMs":85000,"usage":[{"role":"solo","model":"model-v1","input":5000,"output":800,"usd":0.32}]}'
# Complete every assignment, one host receipt per team and cell, then:
node ops/study.ts freeze expedition 'Frozen policy, prompts and run protocol identifier' solo team
node ops/study.ts jobs expedition holdout
# Run and meter the released jobs. No interim holdout reports.
node ops/study.ts finish expedition
```

The study host must enforce wall time and total team inference limits. A cost receipt seals the assignment. Missing receipts, over-budget runs, unexpected actors and replay mismatches cannot earn a win. Server-side attempts are shared across all roles. Paired results are stratified by family; the example is a workflow smoke test, not a powered comparison.

### Model scope

The operational kernel is deliberately separate from cockpit saves, but uses the same flight, power, industry, crew, fleet and assembly simulation. Planet sizes and system scale are fictional. Worlds are selected from the Farpoint system, not arbitrary unbounded planetary generation. Precision motion uses prescribed planetary rails and a local dominant body plus perturbations, not a self-gravitating universe. A radio path models geometry, rate, energy and light time, not a bit-level modem. Measurements have deterministic clock-binned noise, not a validated sensor error budget. Thermal, biological, fault and fatigue parameters are gameplay-scale engineering approximations. The two-day settlement trial demonstrates continuity across local day/night cycles, not indefinite ecological closure. A disconnected client can resume an accepted request, but simulation time is not a real-time background daemon.
