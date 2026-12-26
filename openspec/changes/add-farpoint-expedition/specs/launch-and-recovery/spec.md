# Launch and recovery

## Purpose

Take a manufactured vehicle from a real pad to orbit and back, retaining the engineering and economic consequences of agency or commercial lift.

## ADDED Requirements

### Requirement: Surface preparation and launch choice
An agency SHALL reserve a launch opportunity for its actual vehicle, load and crew, inspect reported conditions, load accessible propellant and payload, arm or abort, and conduct its own ascent. Pad, staffing, geography, weather, occupancy, clearance, launch windows and expenditure MUST constrain the operation. An abort MUST preserve elapsed work, losses and occupied capacity until released.

#### Scenario: Two missions require one pad
- **WHEN** weather holds a booked vehicle on the pad and a second is ready
- **THEN** neither receives a free departure, the agency can wait or clear the pad at the published cost and the affected deadlines continue to run

### Requirement: Accounted commercial insertion
Commercial lift SHALL be an optional contract with published launch location, queue, mass and interface limits, price, custody, delivery envelope, failure terms and insertion record. It MUST NOT deliver directly to an arbitrary destination or qualify an agency's ascent, recovery or reuse. Charter rules can require independent flight evidence even when purchase is allowed.

#### Scenario: Purchasing insertion rather than developing a launcher
- **WHEN** a provider accepts a satellite and delivers it to the contracted parking orbit
- **THEN** the same serial appears with the measured post-service state and paid charges; phasing, rendezvous and unloading remain unsatisfied and no self-launch credit is recorded

### Requirement: Finite agency flight
Every scored agency leg SHALL use finite thrust and attitude authority, actual starts, feed, mass, fuel, thermal, aerodynamic and terrain constraints. The system MUST support staged ascent, injection, low-thrust transfer, correction, rendezvous, braking and descent. A vector, schedule, qualified route, assistance tool or nested policy MUST NOT cause an instantaneous agency burn, guaranteed capture or arrival.

#### Scenario: A loaded stage fails to insert
- **WHEN** additional cargo or an isolated feed prevents achieving the required velocity before shutdown
- **THEN** fuel and time already spent stay spent, the vehicle follows its actual trajectory and the agency can attempt a physically possible recovery rather than receiving the planned orbit

#### Scenario: An electric transfer enters eclipse
- **WHEN** commanded thrust requires more power than remains in storage during darkness
- **THEN** delivered thrust, thermal state and trajectory reflect the available power, and attitude and reacquisition requirements still govern resumption

### Requirement: Physical delivery and deployment
An orbital exchange SHALL require a compatible approach, clear ports, alignment, capture, latch and transfer; surface work SHALL require safe relative touchdown, local access and deployment of real equipment. Separation MUST preserve remaining contents, physical recoil and individual identities. A remote work order MUST NOT create a new site without delivered starter capability.

#### Scenario: A precursor deploys the first installation
- **WHEN** an uncrewed lander reaches a surveyed site with a portable power supply, communications, machine and construction tools
- **THEN** unloading, anchoring, deployment, local power and acceptance consume actual capacity before any installation can support later arrivals or inhabitants

#### Scenario: Cargo arrives near the wrong port
- **WHEN** a freighter achieves proximity but its docking adapter is incompatible
- **THEN** no material, passengers, payment for acceptance or service credit moves until a compatible physical exchange occurs

### Requirement: Recovery is a lifecycle, not a refund
A separated stage or landed vehicle SHALL retain position, identity, damage, heat, contents, outstanding claims and duty history until recovered, lost or dismantled. Dispatch after recovery MUST require the applicable inspection, repair, replenishment, clearance and active qualification or test authorization. Only a new completed flight of the same retained vehicle counts as reuse.

#### Scenario: An expensive booster survives a hard landing
- **WHEN** damage leaves the returned booster recoverable but outside its approved envelope
- **THEN** its next routine departure is refused until repaired and tested; purchasing a replacement cannot inherit that hull's flight count
