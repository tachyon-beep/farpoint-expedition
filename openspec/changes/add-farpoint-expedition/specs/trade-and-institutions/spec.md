# Trade and institutions

## Purpose

Make locally scarce goods, transport, industrial capacity, external funding and reputation influence long-term agency decisions.

## ADDED Requirements

### Requirement: Local, backed offers and clearing
Markets SHALL expose timestamped local quotes, units, reference stocks, accepted currencies, fees, capacities, delivery terms, validity and price bounds. Subsequent prices MUST respond to free inventory and backed unmet demand at a declared cadence. Unfunded bids and duplicate offers of encumbered stock MUST NOT move prices. Clearing MUST follow published price, time and tie rules and reconcile partial fills.

#### Scenario: Two customers compete for one lot
- **WHEN** eligible same-price orders at one clearing exceed available stock
- **THEN** the earlier eligible order and then the declared tie-break determine fills, no lot is allocated twice, and unfilled claims and escrow follow the published expiry rules

#### Scenario: A shortage has local consequences
- **WHEN** demand depletes an orbital market while equivalent surface goods remain unshipped
- **THEN** the next local quote responds within its bounds, transport and manufacturing retain real costs, and repeated quote requests do not change prices

### Requirement: Accountable obligations and settlement
An agency SHALL be able to price, accept, decline, defer, renegotiate, fulfill or default on delivery, service, research, industrial, employment and transport contracts. Terms MUST identify parties, versions, deadlines, quality, destination, custody, reserved capacity, payment triggers, recourse and penalties. Only authorized mutual amendment changes an accepted obligation. Transfers of title MUST NOT move physical stock.

#### Scenario: A cargo changes owner at the depot
- **WHEN** a buyer acquires title to fuel held at a remote depot under a separate delivery contract
- **THEN** the fuel remains at that depot, entitlement changes once, and delivery revenue remains contingent on actual acceptance at the contracted destination

#### Scenario: A delayed shipment misses a deadline
- **WHEN** a unilateral extension is proposed but no counterparty accepts before the deadline
- **THEN** the original terms determine breach, outstanding cargo and penalties and neither a late delivery nor a later amendment erases the missed commitment

### Requirement: Auditable finance, insurance and reputation
All payments, holds, fees, capital purchases, recurring costs, debt, premiums, claims, subsidies and penalties SHALL reconcile in integer monetary units with named counterparties or declared external sources and sinks. Credit limits and solvency MUST include committed exposure. Loss coverage MUST require a prior policy and a unique covered event. Fulfillment history MUST affect future eligibility or terms.

#### Scenario: An insured carrier is destroyed
- **WHEN** coverage is active at the loss and the insured party submits the same physical loss twice
- **THEN** only the covered amount net of exclusions and prior payments is settled, the insurer incurs the matching cost and no replacement inventory appears

#### Scenario: Bookkeeping cannot fund an expansion
- **WHEN** cash is already pledged, a customer has not yet accepted the goods and the agency trades between its own sites
- **THEN** committed funds cannot be pledged again, internal movement creates no external earnings and expansion exceeding available credit is refused

### Requirement: Independent, bounded institutions
Launch providers, miners, research institutions, settlement administrations, freight carriers and public funders SHALL act under versioned deterministic policies, constrained by their own delivered information, finite budgets, inventory, staffing and capacity. They MUST compete, commission work and honor or breach contracts without participant plans, private physical truth, future knowledge, free transport or external model calls.

#### Scenario: A competing shipment occupies a launch opportunity
- **WHEN** a carrier acquires the last available slot before the participant's order
- **THEN** capacity is unavailable to the participant under the same rules, the competitor pays for its use and dispatch still requires actual equipment and custody

#### Scenario: The same institutions face different agencies
- **WHEN** matched worlds share external endowments and one agency buys all available filters
- **THEN** earlier decisions are identical, later policies can react to the observed shortage and reopening the same world reproduces decisions, prices and commitments

### Requirement: Investment and recurring funding
An agency SHALL be able to compare local production and import economics, commission infrastructure, negotiate multi-period funding and bear operating, maintenance and retirement costs. Rewards MUST depend on accepted outputs or verified terms, not plans. Withdrawal of funding MUST constrain future choices without deleting obligations.

#### Scenario: An industrial site becomes competitive
- **WHEN** repeated freight demand increases and an agency has financed local refining instead of repeated imports
- **THEN** reports separate sunk cost, recurring cost, throughput, accepted revenue and remaining obligations so the realized break-even point is measurable, not a predefined reward
