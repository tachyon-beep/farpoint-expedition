# Expedition world

## Purpose

Let a team operate, leave and resume one continuous world through an assigned interface without changing historical rules or exposing physical truth.

## ADDED Requirements

### Requirement: Explicit ruleset and compatibility
An operator SHALL create a version-pinned Expedition sandbox or scored assignment. A binding MUST select exactly one supported world, actor, role and active grant. Existing flights, Darkstar, Mission Operations and Endurance assignments MUST retain their original behavior, stored evidence, discovery surface and replay without conversion.

#### Scenario: Old and new clients reconnect
- **WHEN** a historical flight, an Endurance assignment and an Expedition world share storage and reopen in a different order
- **THEN** each client sees only its original tools and state, and pre-existing recordings replay unchanged

#### Scenario: Unsupported or conflicting binding
- **WHEN** a client specifies multiple assignment types or the host lacks the pinned ruleset
- **THEN** the host refuses to bind before discovery and does not convert, advance or rewrite any assignment

### Requirement: Continuous asset and agency state
Strategic, workshop, flight and local control SHALL operate on the same physical assets, roster, accounts, claims, communications and elapsed time. Moving between activities MUST NOT restore fuel, erase wear, create a second item, refresh a remote measurement or pause background duties.

#### Scenario: A logistics officer takes over after ascent
- **WHEN** a pilot launches a damaged carrier, transfers command and disconnects while its destination continues consuming water
- **THEN** the receiving desk inherits the same hull, spent fuel, damage, outstanding orders and cargo, and the destination has consumed supplies for the elapsed interval

### Requirement: Causal advances
Time SHALL advance explicitly on a microsecond grid to the requested instant or an eligible stop. Elapsed work and safety losses precede new actions. Grants and orders expire exclusively; physical completions at an inclusive deadline count. Simultaneous claims MUST resolve in a published stable order. Sampling, client order of reads and restarting MUST NOT change physical decisions.

#### Scenario: An arrival coincides with a shortage and a lease expiry
- **WHEN** delivery completes at its deadline after a service interruption and a new command is attempted at the lease end
- **THEN** delivery counts once, the prior interruption remains, the expired actor cannot issue the command and no new work consumes elapsed time retrospectively

#### Scenario: Long waits cross concurrent operations
- **WHEN** a coast, a controller cutoff, a short power loss, a local trade and a shift change occur during one wait or many smaller waits
- **THEN** both executions preserve event order, service verdicts, stocks and charges, timed actions agree within one tick and continuous safety crossings agree within 0.1 s of the refined reference

### Requirement: Bounded participant surface
An assigned controller SHALL obtain its contract, units, frames, authority, deadlines, next actions and latest evidence through a role-specific handbook, a briefing no larger than 8,192 UTF-8 bytes and scoped detail pages. Reports MUST distinguish observation, receipt, pending intent and confirmed result. A scored controller MUST NOT access seeds, undiscovered truth, unassigned work, privileged forecasts, solvers or other worlds.

#### Scenario: The briefing cannot fit the fleet
- **WHEN** a fresh controller joins a 128-ship assignment with unresolved work
- **THEN** it can locate omitted items via counts and stable scoped pages, identify stale data and resume an authorized operation without source files or operator help

#### Scenario: Two sites differ only in hidden damage
- **WHEN** the same authorized request, query, watch and validation sequence is run before the differing observation arrives
- **THEN** normalized public results, available tools, stop reasons and pagination reveal no difference; the physical result appears only through eligible evidence

### Requirement: Durable and scoped interventions
Every write SHALL validate its revision, unique retry key, all affected authorities and any exact reviewed terms. One committed disposition, including a chargeable refusal, MUST consume at most one intervention across retries. A long advance SHALL resume at durable boundaries without charging twice or permitting a stale continuation to overwrite later work.

#### Scenario: Reply lost after competing approval
- **WHEN** an approved procurement commits, the client loses its reply, retries identically and then changes the beneficiary under the same key
- **THEN** the retry returns the original disposition, the changed request is rejected and only one purchase and charge exist

#### Scenario: A continuation crosses a conflicting decision
- **WHEN** a second desk commits a change after an advance stops partway
- **THEN** resumption using the obsolete token is refused and the latest checkpoint remains authoritative

### Requirement: Reproducible release and rollback
The operator SHALL replay from genesis or a selected checkpoint using pinned versions, including unsettled work, delayed evidence, policy state and charges. A mismatch MUST identify the first divergent boundary. Disabling new Expedition creation MUST leave historical assignments usable and Expedition records available for a compatible build.

#### Scenario: Restart during a shipment and a scheduled duty change
- **WHEN** the host restarts at a partial advance with a shipment in flight and pending change of authority
- **THEN** resumed and uninterrupted histories agree on state, event sequence, recipients, costs and verdict on the supported runtime, without duplicate effects
