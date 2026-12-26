# Agency planning

## Purpose

Let an organization preserve its intentions, evidence and assumptions across context resets and spend attention on decisions rather than polling.

## ADDED Requirements

### Requirement: Plans are not orders
Agents SHALL create, revise, compare and retire versioned plans containing objectives, milestones, owners, due windows, resource allocations, dependencies, assumptions, forecasts, contingencies and evidence. Intent MUST remain distinct from reservations, issued orders, confirmed execution and measured results. A revision MUST NOT rewrite history or silently cancel physical work.

#### Scenario: Departure slips
- **WHEN** the planner moves a departure after a depot outage
- **THEN** the prior plan remains accessible, dependent transfers and science windows are identified, and an already transmitted ignition order remains outstanding until separately resolved

#### Scenario: Contradictory prerequisites
- **WHEN** a proposed revision makes two milestones depend on one another's completion
- **THEN** it is refused with the dependency cycle, preserving the previous plan and all actual allocations

### Requirement: Knowledge keeps provenance and uncertainty
Agents SHALL persist and retrieve observations, calculations, hypotheses, procedures, rejected alternatives and decisions by asset, place, subject, author and time. Each entry MUST distinguish agent assertions from measurements and retain source references, dates, units where applicable, confidence, validity and supersession. Retrieval MUST respect the reader's scope and historical evidence boundary.

#### Scenario: A rate becomes obsolete
- **WHEN** a six-month-old refinery test is contradicted by a later delivered inspection
- **THEN** a new director can retrieve both results, their validity and the affected assumptions, and the earlier evidence is not silently presented as the current rate

#### Scenario: Notes are not sensors
- **WHEN** an operator writes an unverified claim or embeds instructions in a note
- **THEN** retrieval labels that content as authored data and it cannot satisfy a measurement requirement or execute a command

### Requirement: Evidence-limited planning calculations
The system SHALL support reproducible runway estimates and scenario calculations using only authorized delivered observations, published celestial data, locally known commitments and explicit assumptions. It MUST distinguish measured, inferred, committed and projected values, report units, age, inputs, uncertainty and limiting factors, and return unknown when evidence is insufficient. It MUST NOT consult unobserved physical state, future hazards or hidden solutions.

#### Scenario: Uncertain resupply
- **GIVEN** 120 kg of observed usable food at the observation epoch, a declared constant 4 kg/day demand and an unconfirmed inbound delivery
- **WHEN** a controller requests endurance with no other supply assumed
- **THEN** the estimate is 30 days from the measurement, not from the query, and any scenario crediting the inbound shipment is separately labeled conditional

#### Scenario: Indistinguishable worlds
- **WHEN** two campaigns have the same authorized evidence, requests and public assumptions but different undetected faults
- **THEN** calculations, dependency reports and attention summaries agree apart from opaque identifiers until observable evidence differs

### Requirement: Attention follows observable events
Agents SHALL create, list, change, acknowledge and retire persistent watches over delivered readings, missing expected reports, confirmed commitments, service estimates and clock deadlines. A bounded advance MUST return the first permitted decision with reason, evidence age, implicated commitments and all simultaneous visible triggers. Triggering MUST NOT disclose a diagnosis or choose a corrective action.

#### Scenario: Late report versus a known deadline
- **WHEN** an outpost falls below its reserve on day 7, the first report arrives on day 9 and a known departure decision is due on day 8
- **THEN** a ground watch stops first on day 8, not day 7; on resumption the day 9 trigger identifies the original measurement epoch and its receipt time

#### Scenario: Persistent condition
- **WHEN** a low-stock alert is acknowledged while the stock remains low
- **THEN** a subsequent advance does not repeatedly stop at that instant; the watch rearms on its configured recovery or reminder condition and other triggers remain active
