# Planetary systems

## Purpose

Provide unfamiliar, reproducible destinations with coherent dynamics, exploration costs and locally varying environmental hazards.

## ADDED Requirements

### Requirement: Reproducible and isolated generation
The operator SHALL be able to reproduce a realized system from its generator version, seed and declared constraints. Realizations MUST be isolated across assignments, including shared body identifiers and simultaneous epochs. Reading, visiting or naming a body in a different order MUST NOT change its properties or future external conditions.

#### Scenario: Two systems share local names
- **WHEN** worlds with different masses and climates are advanced interleaved and then independently after reopening
- **THEN** each matches its own isolated reference for orbits, light, contact, terrain and hazards, including at an identical timestamp

### Requirement: Diverse but physically screened architectures
The generator SHALL support rocky and atmospheric worlds, airless moons, gas giants, asteroid populations, eccentric and inclined trajectories and separated binary companions in supported domains. It MUST enforce documented physical and separation bounds, cap generation attempts, retain rejection reasons privately and distinguish valid geometry from demonstrated mission feasibility.

#### Scenario: A proposed satellite intersects another body's domain
- **WHEN** a candidate crosses a collision or stability exclusion over the screened range
- **THEN** it is rejected before play, and exhaustion produces an explicit generation failure rather than a silently substituted system or a claim of mission infeasibility

#### Scenario: A campaign encounters varied targets
- **WHEN** a validation bank spans the supported architectures
- **THEN** it includes an inclined eccentric transfer, a moon of a giant, a tracked asteroid target and a separated binary, with a reachable solid surface distinct from the giant's non-landable atmosphere

### Requirement: Consistent forces and frames
Every flight, prediction allowed by its information regime, environment, contact calculation and instrument SHALL use consistent time, frame and body definitions. A change of dominant source MUST preserve inertial state within declared tolerances. Binary motion MUST conserve its prescribed barycentre without counting a fictitious third mass. Unsupported propagation combinations MUST be refused before allocation.

#### Scenario: A probe crosses a companion boundary
- **WHEN** the same crossing is integrated with refined steps and partitioned waits
- **THEN** position and velocity transform back to the same inertial trajectory within the release tolerances, with no paid burn, artificial velocity jump or additional central acceleration

#### Scenario: A survey craft enters a shadow
- **WHEN** one body occludes the star along a finite sightline while the craft transmits to another site
- **THEN** solar flux, battery use and optical visibility reflect the shadow while radio access depends on its own path and equipment

### Requirement: Local fields and endogenous consequences
The system SHALL supply spatially correlated terrain and finite deposits, atmospheric composition and profiles, seasons, polar darkness, stellar variability and radiation exposure. Matched worlds MUST share external fields, not depletion, wear, shelter, demand or other consequences of different actions.

#### Scenario: Mining the same deposit twice
- **WHEN** two expeditions sample the same area and only one extracts material
- **THEN** environmental forcing remains matched, extraction is charged to that location and subsequent recoverable quantities diverge by the physical depletion, including after restart

#### Scenario: Polar winter changes the value of a site
- **WHEN** latitude and season produce extended darkness during an otherwise productive period
- **THEN** observed irradiance, generation and thermal demand change consistently; a backed-up facility can maintain service while an unprotected one can fail without a scripted outage
