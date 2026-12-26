# Agency strategy

## Purpose

Give long-lived infrastructure a purpose and let operators choose which future capabilities to buy, build, investigate or decline.

## ADDED Requirements

### Requirement: Finite procurement and launch capacity
Haven SHALL supply a bounded catalog with published prices, initial stocks, production throughput, availability, lead times, assembly and pad capacity. The agency MUST commit funds and capacity before an order can mature, account for recurring upkeep and charge actual cancellation or failure costs. Procurement MUST deliver locally and never launch, install or service remote assets instantly.

#### Scenario: Two orders compete for the last production slot
- **WHEN** one accepted vehicle order occupies the remaining assembly slot and reserves its cost
- **THEN** a second order cannot reuse its slot or funds, and an assembled vehicle waits for the occupied pad to clear before launch

#### Scenario: Cancel after fabrication starts
- **WHEN** the director cancels an order after materials have been consumed
- **THEN** only recoverable funds and unused capacity return, and completed goods, work in progress and scrap retain local custody

### Requirement: Obligations are time- and service-specific
The agency SHALL receive owner-attributed obligations with location, required quantity or service level, due interval, priority, dependencies and evidence of fulfillment. Crew consumption, rotation, inspections, supply, construction and scientific work MUST generate recurring or conditional needs. Loss of a supplier MUST leave unmet demand visible rather than deleting the requirement.

#### Scenario: One diversion creates two shortages
- **WHEN** the sole tug is diverted to deliver a replacement part instead of scheduled oxygen and food
- **THEN** both dependent commitments remain trackable with revised expected coverage and actual deficits accrue only where and when service is short

#### Scenario: Late recovery
- **WHEN** an installation restores service after an outage and then exceeds its production target
- **THEN** the past outage duration and missed due interval remain in its service record rather than being offset by surplus

### Requirement: Opportunities have opportunity costs
The system SHALL offer optional time-bounded science, coverage, transport, local independence and rescue-readiness opportunities against the same limited assets as essential work. Operators MUST be able to accept, defer, decline or abandon them with recorded rationale and declared consequences; declining optional work alone MUST NOT fail mandatory goals.

#### Scenario: Seasonal science conflicts with relief
- **WHEN** one vehicle cannot meet both a seasonal observation window and essential relief and the agency declines the science opportunity
- **THEN** its resources remain available for relief and the lost science opportunity is reported separately from survival and primary success

### Requirement: Science yields usable evidence
Research SHALL require appropriate equipment, location, duration, data or samples, power and return of results. Surveys and experiments MUST yield attributable observations of deposits, environment, navigation, equipment performance or construction suitability that can change subsequent planning. Replaying or retransmitting a result MUST NOT create a new discovery.

#### Scenario: Two prospects compete
- **WHEN** a survey observes ice content and bearing strength at two sites and only one result has reached ground
- **THEN** planning can cite the delivered site's measurements with uncertainty while the other remains unknown to ground; a later field measurement can supersede the estimate without rewriting history

#### Scenario: An instrument finishes during blackout
- **WHEN** a valid multi-epoch study is stored locally but transmission fails
- **THEN** its evidence occupies local storage and no ground-return objective is credited until the required results actually arrive
