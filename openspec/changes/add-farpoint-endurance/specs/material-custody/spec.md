# Material custody

## Purpose

Make logistics a problem of delivering the right material to a usable location at the right time, with auditable conservation and competing demands.

## ADDED Requirements

### Requirement: Located, typed stock
Every physical lot or serialized item SHALL have one custodian and location, quantity and unit, mass, storage constraints, origin, condition and availability time. The catalog MUST distinguish chemical, electric and translation propellants; water, oxygen, food and carbon dioxide; raw and processed feedstocks; structural, electronic and service parts; samples, equipment, modules, waste and scrap. Information MUST NOT count as physical cargo.

#### Scenario: The wrong fuel is present
- **WHEN** a ship has enough total propellant mass but only electric feedstock available for a chemical burn
- **THEN** propulsion cannot consume the incompatible stock, and its mass still contributes to the ship's inertia and launch load

#### Scenario: Location and custody matter
- **WHEN** a sample's scan is downlinked and the physical sample is still in a lander
- **THEN** the receiving laboratory gains the data but cannot conduct a material assay until actual sample delivery

### Requirement: Physical transfer and reconciliation
Transfers SHALL require custody rights, a physically usable connection, compatible capacity, energy, time and transfer equipment. Movement MUST debit a source and credit its receiver exactly once for the amount actually passed. Partial transfers, releases, spills, destruction and diversions MUST reconcile loaded mass, custody, capacity and remaining obligations.

#### Scenario: Disconnect during pumping
- **WHEN** a 100 kg transfer is interrupted after 35 kg has reached a docked receiver with no line loss
- **THEN** the source holds 35 kg less, the receiver 35 kg more, 65 kg remains undelivered and a retry cannot duplicate the completed transfer

#### Scenario: Remote inventory is not a pool
- **WHEN** a station requests stock at another unconnected facility on the same body
- **THEN** no stock moves without a physical transport leg or installed compatible link, even if both belong to one agency

### Requirement: Local commitments and reserves
The system SHALL distinguish usable physical stock, protected emergency floors, committed amounts, pending requests, projected arrivals and free stock by location and time. Confirmed allocations MUST NOT exceed unencumbered supply. Ground intent MUST NOT lock unknown remote inventory instantaneously; the responsible custodian confirms or refuses it through the applicable communication path.

#### Scenario: Two missions share a depot
- **GIVEN** a depot with 4,000 kg usable fuel, 2,500 kg and 800 kg committed and a separate 500 kg emergency floor
- **WHEN** a new ordinary reservation requests 201 kg
- **THEN** the custodian refuses it; exactly 200 kg is uncommitted, and an inbound order does not increase that quantity before unloading

#### Scenario: Emergency diversion
- **WHEN** an authorized emergency breaks a reservation or draws below a protected floor
- **THEN** the action records the actor, authority, quantity and reason, revises remaining coverage and flags every affected commitment for its owner when notice arrives

#### Scenario: Competing requests and expiry
- **WHEN** two valid requests would consume the same final lot and the winning reservation subsequently expires unused
- **THEN** only one is confirmed, expiry releases only its unused allocation, and no expired or rejected request silently consumes the lot

### Requirement: Conserved lineage
Every production, procurement, consumption, installation, recovery or disposal event SHALL account for inputs, outputs and named external sources or sinks. Mixed and split stocks MUST preserve proportional origin. A quantity MUST NOT earn repeat delivery credit for circulation, or be credited simultaneously as stored, installed, in transit and consumed.

#### Scenario: Refined product is mixed and burned
- **WHEN** 100 kg of local fuel is mixed with 300 kg imported, 200 kg burns and the remainder is offloaded
- **THEN** at most 50 kg of the delivered mixture counts as local, and pumping the same mixture back and forth cannot increase net local delivery

#### Scenario: A freighter is lost
- **WHEN** a loaded freighter is destroyed without salvage
- **THEN** cargo is recorded as lost once rather than restored to origin, received at destination or left available for a future assignment
