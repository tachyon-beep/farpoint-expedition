# World history

## Purpose

Keep a large interplanetary program recoverable and auditable without loading its whole history into an agent's context or altering earlier Farpoint missions.

## ADDED Requirements

### Requirement: Opt-in world and stable identities
Endurance SHALL support at least 128 concurrently registered spacecraft plus installations and their individually identifiable crew, equipment and stores. Identities MUST survive transfer, docking, separation, repair, retirement and loss. Prior Farpoint flights, Darkstar trials and Mission Operations assignments MUST retain their interfaces, saves and replay behavior without conversion.

#### Scenario: Beyond two-digit ship numbers
- **WHEN** the agency commissions its 128th spacecraft, transfers a serialized engine from the first and retires that hull
- **THEN** the new hull is addressable, the transferred engine keeps its history and the retired identity remains queryable but cannot fly again

#### Scenario: Existing and new assignments coexist
- **WHEN** a database with earlier flights and operations is opened for an Endurance campaign
- **THEN** its earlier histories remain separately retrievable and replayable and the campaign cannot issue orders to their assets

### Requirement: Atomic, repeatable interventions
The system SHALL bind each mutation to campaign, actor, authority, expected revision, request key and payload. Accepted changes, executed prefixes, receipts and charges MUST survive or fail together. A retry by an authorized caller with the same binding MUST return the recorded disposition without re-execution or double charge. Changed intent under a used key MUST be refused.

#### Scenario: Lost acknowledgement to a ground submission
- **WHEN** a client loses its response after a shipment assignment commits, restarts and retries with the same request
- **THEN** the original shipment and revision are returned with exactly one reservation and one charge; a changed manifest under that key is rejected

#### Scenario: Concurrent stale writer
- **WHEN** two actors write against one revision and the first commits
- **THEN** the second sees a revision conflict, cannot overwrite the winner and can retrieve its own recorded rejection without a second charge

### Requirement: Checkpoint recovery and versioned replay
Endurance SHALL identify world, rules, physics, evidence and protocol versions and retain the initial conditions, accepted interventions, attribution and autonomous outcomes required to reconstruct a run. Recovery MUST resume from a consistent committed checkpoint. Under the same supported runtime and versions, replay from genesis or a checkpoint MUST reproduce receipts, event order and final authoritative state exactly.

#### Scenario: Interrupted work and in-flight radio
- **WHEN** a checkpoint contains an unfinished fabrication batch, an outstanding authority lease, a vehicle under thrust and a receipt traveling to ground
- **THEN** restarting and replaying reproduce uninterrupted progress, fuel, deadlines, loss or delivery of that receipt and the final verdict

#### Scenario: Unknown version or divergent trace
- **WHEN** the operator requests continuation under an unsupported rules version or replay detects a mismatching event
- **THEN** the operation fails explicitly with the incompatible version or first divergent boundary, leaving the source record unchanged and never certifying a match

### Requirement: Tiered, attributable history
The system SHALL retain orders beyond 1,024, journal entries beyond 512 and telemetry history beyond 96 packets, queryable by time, asset, actor, kind and stable bounded cursor. It MUST preserve decisions, custody events, receipts and cited evidence through the campaign. Older routine observations MAY be reduced only under a published retention policy that distinguishes aggregates, gaps and raw samples.

#### Scenario: Old evidence remains explainable
- **WHEN** old routine samples have been compacted after a busy interval with a brief charge collapse
- **THEN** an authorized reader can recover the interval, count, extrema, missing-data markers, units and original pinned measurements without mistaking a summary for a sensor reading

#### Scenario: Concurrent appends during pagination
- **WHEN** a reader pages through an as-of history while another actor commits more events
- **THEN** the cursor yields every authorized matching record at that boundary once, without importing later knowledge
