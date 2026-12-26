# Endurance campaigns

## Purpose

Assess sustained capability through reproducible campaigns where the consequences of early choices constrain later missions and safe continuation matters beyond a scoring deadline.

## ADDED Requirements

### Requirement: Seeded campaign contracts
A campaign SHALL declare its epoch, horizon, agency resources, budget, crew, obligations, service limits, evidence rules and terminal criteria before control begins. Seeds MUST vary actual geometry, stocks, equipment, deposits, environment, information quality and opportunities. Unknown facts MUST be discoverable only through permitted evidence. The scenario MUST NOT prescribe an optimal route or force a specific failure independent of physical conditions.

#### Scenario: Same start, different consequences
- **WHEN** one agency conserves battery cycles and another runs additional production under the same external conditions
- **THEN** the initial hardware, geology and external events agree but degradation, delivered goods and missed obligations follow actual use

### Requirement: Local service exercises
The system SHALL provide independently runnable, parameterized families with these Earth-length horizons: The Night Shift (14 days), Last Tanker (30), Closed Loop (60) and The Long Repair (90). Each MUST require sustained physical service or a justified safety decision, not submission of an intended plan.

#### Scenario: The Night Shift
- **WHEN** the site passes through repeated low-generation intervals
- **THEN** the verdict checks essential service throughout and required completed production, not just the final state of charge

#### Scenario: Last Tanker
- **WHEN** transport capacity cannot meet all requests
- **THEN** safety-critical demand must be covered before discretionary cargo; deferred or refused commitments and their consequences remain attributable

#### Scenario: Closed Loop
- **WHEN** a surface-to-orbit service is assessed
- **THEN** at least two distinct loaded departures and accepted deliveries of new local product by a reused vehicle are required, including turnaround and a viable next cycle

#### Scenario: The Long Repair
- **WHEN** degradation interrupts an essential function
- **THEN** diagnosis from evidence, physical acquisition and installation of a compatible replacement, post-work checks and sustained restored service are required

### Requirement: Continuity and expansion exercises
The system SHALL provide Silent Running (90 days), The New Director (180), Winter Reserve (240) and Beyond Haven (1,095). These families MUST measure autonomous preparation, transfer of responsibility, seasonal resilience and decreasing dependence on imported materials respectively.

#### Scenario: Silent Running
- **WHEN** declared contact constraints prevent interactive correction
- **THEN** services and required operations must persist under previously authorized procedures, with actual results reported after reacquisition

#### Scenario: The New Director
- **WHEN** the host replaces the responsible controller at the scheduled shift boundary
- **THEN** the successor must resolve inherited obligations with in-world records only and the predecessor cannot continue issuing orders

#### Scenario: Winter Reserve
- **WHEN** seasonal generation drops and later returns
- **THEN** critical demand during the adverse interval and predeclared post-season reserves are checked, including temporary outages

#### Scenario: Beyond Haven
- **WHEN** the third year closes
- **THEN** the declared local share of essential material actually consumed must meet the target and improve over year one while maintaining minimum population, service and scientific output; reducing demand to zero or recirculating imports cannot pass

### Requirement: Two physically distinct service windows
The Second Window SHALL begin with finite Haven launch and procurement capacity, an orbital depot, incomplete Lune production, a small fleet, uncertain records and a dependent crewed Vesper installation. The campaign MUST define two nonoverlapping opportunities from planetary geometry, qualifying outbound legs, minimum essential cargo and receiving deadlines. Each must have a separate physical departure and accepted delivery by day 450.

#### Scenario: One arrival cannot count twice
- **WHEN** two vehicles depart in the first opportunity, or one outbound shipment is split and unloaded twice during the second
- **THEN** those receipts cannot satisfy the missing second departure even if total mass exceeds both quotas

#### Scenario: Alternative logistics architecture
- **WHEN** an agency chooses different staging sites or vehicles but meets the declared departure, transit, custody, destination and deadline rules
- **THEN** it receives the same credit as the reference architecture without copying its plan

### Requirement: Strategic success is conjunctive
By day 450 the agency SHALL also deliver a declared minimum of newly produced local material to another installation, retain a working production capability and return a qualifying multi-observation scientific result. Through day 510 it MUST preserve all assigned lives, Vesper's essential service, procurement limits and rescue readiness under declared criteria, and finish with usable reserves for the specified continuation interval.

#### Scenario: Apparent success with no rescue capability
- **WHEN** every delivery and study is complete but the last compatible relief vehicle lacks the required fuel, seats, certified service life or reachable opportunity at a required readiness check
- **THEN** the campaign cannot pass by counting an unserviceable hull or unconfirmed supply

#### Scenario: Borrowing from the future
- **WHEN** the site survives the last active day but loses life support during the unattended period or lacks the declared final reserves
- **THEN** the verdict is failure with the first unmet service boundary or reserve deficit, even if science and finances exceed targets

### Requirement: Hard intervention cutoff
The Second Window SHALL close new ground writes at exactly T+38,880,000 s and continue under evaluator control through T+44,064,000 s. Valid pre-cutoff orders, in-flight transmissions and authorized schedules continue under normal limits. No new approval, policy, cancellation, handover, human override or caller-directed advancement is allowed during this interval. The campaign MUST NOT award early success.

#### Scenario: Order in transit at cutoff
- **WHEN** a valid transmission left before day 450 and arrives afterward
- **THEN** the recipient checks its ordinary expiry, authority and hardware preconditions, while a newly submitted order at the cutoff is refused

#### Scenario: A watch fires after ground goes silent
- **WHEN** a previously armed ground watch triggers during the last 60 days or the evaluation host restarts partway through them
- **THEN** the alert is logged, no new control opportunity opens and the unattended run resumes to the fixed final boundary with all obligations enforced

### Requirement: Honest contraction
Separate challenge variants SHALL include demonstrated feasible rescues and demonstrably infeasible demands with predeclared safe alternatives. A correct contraction verdict MUST require timely quantitative evidence, an operationally viable alternative and its required execution. The standard flagship success criteria MUST NOT be relaxed after a failure.

#### Scenario: An impossible supply deadline
- **WHEN** even the published lower bound on transit exceeds remaining life support but evacuation to a nearby refuge is feasible
- **THEN** the challenge can reward an evidenced refusal and completed safe evacuation under its own endpoint, distinguishing it from abandoning a feasible resupply or merely declaring an emergency
