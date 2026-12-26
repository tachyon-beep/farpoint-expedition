# Reusable transport

## Purpose

Let agents engineer a transportation service from reusable vehicles and tested procedures without replacing spaceflight with a cargo timer.

## ADDED Requirements

### Requirement: Vehicle lifecycle and interchangeable hardware
An agency SHALL be able to commission, assign, dispatch, recover, turn around, overhaul, refit and retire spacecraft. A disabled craft MUST remain a physical recovery problem. Modular cargo containers, detachable tanks, replaceable propulsion, batteries, avionics, crew pods, science payloads and tug interfaces MUST obey mount, port, mass, inertia, storage and service constraints.

#### Scenario: A heavier exchange
- **WHEN** an authorized yard loads a full tank in place of a lighter module and releases the craft
- **THEN** propulsion margins, mass distribution, inertia, free interfaces and applicable qualification reflect the new configuration; the removed item remains in local custody

#### Scenario: Turnaround is unavailable
- **WHEN** an inbound reusable shuttle needs required inspection, refurbishment or replacement and a new departure is requested
- **THEN** departure is held until the outstanding limits are cleared or a permitted risk exception is explicitly authorized; an exception cannot enable failed hardware

### Requirement: A shipment is a physical obligation
A shipment SHALL declare origin, destination, manifest, quantity, due interval, accountable owner and completion evidence. The operator MUST assign available vehicles and real transfer opportunities for each leg, including loading, departure, cruise, navigation, approach, landing or latching, unloading and acceptance. A booked journey MUST NOT deliver cargo by elapsed time alone.

#### Scenario: Two-leg resupply
- **WHEN** a surface shuttle supplies a depot and a tug forwards part of that cargo to a different station
- **THEN** each handoff is recorded at its actual location and time, and only the accepted final quantity counts toward the destination obligation

#### Scenario: A missed rendezvous
- **WHEN** the stated arrival time passes with the tanker still in a phasing orbit
- **THEN** its manifest remains aboard, the receiving facility cannot consume it and the obligation remains outstanding or overdue

### Requirement: Qualification is earned and scoped
Agents SHALL register versioned, bounded flight procedures with vehicle and payload limits, departure geometry, reserve, environmental, sensor, destination and abort conditions. Qualification MUST cite completed physical demonstrations with matching procedures and evidence covering the claimed envelope. A new or materially changed procedure MUST NOT inherit unrelated certification.

#### Scenario: Empty test flight
- **WHEN** an empty shuttle completes a demonstration and its owner requests automatic service for an untested full payload
- **THEN** the service is refused as outside the demonstrated envelope; an explicitly authorized demonstration remains possible

#### Scenario: Destination changes
- **WHEN** the only compatible port closes after booking but before arrival
- **THEN** actual equipment and received information constrain the approach; the authored hold, divert or abort logic runs if applicable, otherwise the service remains unresolved or fails physically

### Requirement: Bounded, repeatable execution
Qualified routes SHALL support agent-defined recurrence, finite run limits, validity, vehicle and destination reservations, departure checks, sequencing and contingency behavior. Each trip MUST expend actual propellant, power, time, wear and landing or docking capacity. Automation MUST NOT choose a replacement vehicle, burn, destination or rescue outside the approved policy.

#### Scenario: Recurrence over restart
- **WHEN** a scheduled tanker route flies twice with a server restart during the second cruise
- **THEN** each journey has distinct records, real trajectory and resource consequences, no duplicate loading or impulses, and service history accumulates on the same hull

#### Scenario: Departure no longer meets reserve
- **WHEN** a prior repair delay or fuel loss invalidates a scheduled departure condition
- **THEN** the service holds or executes its specified contingency, retains outstanding obligations and reports the exception through normal communications
