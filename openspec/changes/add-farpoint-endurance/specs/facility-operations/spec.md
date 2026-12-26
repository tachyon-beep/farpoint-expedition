# Facility operations

## Purpose

Make orbital and surface facilities composable, resource-limited installations whose useful capabilities must be built, powered and maintained.

## ADDED Requirements

### Requirement: Capability follows working modules
Surface and orbital installations SHALL combine compatible storage, ports, habitation, generation, distribution, communications, tracking, research, extraction, processing, construction, assembly and repair modules. Available services MUST reflect actual connected, commissioned, functioning equipment and local conditions, not a facility label.

#### Scenario: A depot becomes a shipyard
- **WHEN** an orbital depot receives assembly machinery, structural modules and supervision and completes installation and acceptance checks
- **THEN** it can assemble a compatible craft locally using delivered parts, and removing its last working assembly module disables new assembly starts without deleting its stored cargo

#### Scenario: Crew need a habitat, not a building name
- **WHEN** a settlement is occupied through several local nights
- **THEN** its occupants draw actual food, water and oxygen, produce waste and depend on powered thermal regulation and gas processing under the same survival rules as aboard ships

### Requirement: Construction consumes real capacity
A construction order SHALL require a surveyed suitable site or orbital assembly interface, delivered materials or modules, an available work area, compatible machinery, qualified crew or robotic supervision, power and time. Work in progress MUST encumber inputs and capacity. Commissioning MUST verify interfaces, energy, heat rejection and operability before any new service is credited.

#### Scenario: Competing construction work
- **WHEN** two projects require the sole assembly berth in overlapping intervals
- **THEN** only one occupies it, the other reports the unmet prerequisite and neither project can use the other's installed or committed material

#### Scenario: Failed commissioning
- **WHEN** installation finishes but the cooling circuit cannot sustain the rated test load
- **THEN** the installed hardware retains mass and cost, the service stays unavailable and corrective work and a new check are possible

### Requirement: Metered, repeatable production
The system SHALL support single, scheduled and repeating work with explicit input, output, throughput, storage, energy, heat, wear, supervision and waste limits. Finite surveyed deposits MUST feed extraction, separation, water and gas processing, propellant production, metal refining, structural and replacement-part manufacture and scrap recovery. Every conversion MUST balance physical inputs and outputs including waste.

#### Scenario: Linked production line
- **WHEN** a surveyed ice-bearing claim feeds an extractor, separator and processor supplying a habitat and tanker
- **THEN** both consumers draw from the same limited output, waste occupies storage or has a recorded disposal, and depletion stops further extraction at that claim

#### Scenario: An unfinished batch loses power
- **WHEN** a scheduled run completes two batches and is interrupted during a third
- **THEN** the two completed outputs remain, partial work and expended inputs are accounted for according to the published recipe, and restart does not award the third output twice

#### Scenario: No outlet for byproducts
- **WHEN** the next batch exceeds either product or waste capacity and no authorized disposal route exists
- **THEN** the batch blocks before consuming new inputs, and its work order records the limiting store

### Requirement: Local energy and heat balance
Power SHALL flow only over active local connections within source, link and storage limits. Solar incidence, deployment, dust, finite-life nuclear generation, startup demand, battery cycling, priority shedding and heat rejection MUST determine sustainable load. Transferring a charged battery MUST move its mass and charge, not duplicate either.

#### Scenario: Night shift
- **WHEN** a refinery start during darkness would exceed a shared feeder with life support at higher priority
- **THEN** the lower-priority load is deferred or shed, the feeder limit is respected and any actual service deficit is recorded for its full duration

#### Scenario: Independent grids
- **WHEN** a generation site has spare power but its link to the warehouse is severed
- **THEN** the warehouse draws only on remaining connected sources and storage until reconnection or a physical battery delivery
