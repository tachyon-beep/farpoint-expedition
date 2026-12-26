# Campaign time

## Purpose

Let an agency advance a whole fleet over years without making ignored vehicles immune to physics or requiring a decision every simulation step.

## ADDED Requirements

### Requirement: One bounded mission clock
Endurance SHALL expose monotonic mission elapsed seconds from a declared planetary epoch, supporting horizons through 3,650 days of 86,400 seconds each. Only explicit advancement or a preauthorized evaluator continuation SHALL move time. All assets MUST reflect the same committed instant.

#### Scenario: Ten-year horizon
- **WHEN** an operator opens a 315,360,000-second sandbox with two assets on different planets and advances to its horizon
- **THEN** both histories end at that instant regardless of their local rotation periods and further advancement is refused

#### Scenario: Reader disconnects during a coast
- **WHEN** all clients disconnect between advances and later resume or inspect a campaign
- **THEN** no mission time passes, no hazard is redrawn and pending activities keep their original deadlines

### Requirement: Physical continuity across propagation regimes
The simulator SHALL apply active dynamics, event-bounded background evolution or quiescent evolution according to physical conditions, never client focus. It MUST resolve thrust, approach, collision, contact, entry and changes of gravity source before skipping past them, preserving the chosen force model and coupled mass, power, thermal, exposure and crew effects.

#### Scenario: An unattended arrival during another ship's burn
- **WHEN** one ship is burning while an unselected ship approaches an atmosphere or another asset
- **THEN** both reach their actual interaction epochs and the unattended ship cannot coast through impact, docking proximity or an atmosphere without the corresponding dynamics

#### Scenario: A full battery hides an overnight outage
- **WHEN** a long wait spans eclipse, battery exhaustion and complete recharge at a base with a running refinery
- **THEN** the outage, lost work, resets and crew exposure during the deficit are retained even though the final charge is full

### Requirement: Deterministic boundaries
The world SHALL settle physical intervals ending at an epoch, enforce deadlines and safety limits, resolve communications and due work, execute eligible commands in stable priority and acceptance order, then produce observations and evaluate decision stops. Ties MUST NOT depend on query order, focus, client scheduling or the order of asset enumeration.

#### Scenario: A failure and a start coincide
- **WHEN** a pump becomes unusable at the same instant a scheduled job requests it
- **THEN** the job cannot draw an extra interval of production and the recorded reason is available locally before any delayed report

#### Scenario: Two eligible commands tie
- **WHEN** two commands for the same actuator are due together with equal priority
- **THEN** they apply in acceptance order with no intervening physical time, and replay preserves their separate receipts and final setting

### Requirement: Bounded, resumable advancement
An advance SHALL stop at the first requested observable decision, permitted hard boundary, horizon or work limit. It MUST report committed time, revision, reason, remaining requested interval and whether continuation is required. Internal integration boundaries MUST NOT disclose unreported remote events or exhaust pilot budgets just because more computation was needed.

#### Scenario: Work budget reached during a long transit
- **WHEN** a bounded advance requires multiple computation slices
- **THEN** continuation resumes from the committed prefix without a new strategic intervention, skipped deadline or repeated action, and cannot silently continue through a conflicting revision

#### Scenario: Different wait sizes
- **WHEN** a reproducible campaign is advanced to the same time using a long wait or shorter waits with no changes to orders
- **THEN** the same irreversible events and deliveries occur in order and continuous state agrees within the published numerical tolerances
