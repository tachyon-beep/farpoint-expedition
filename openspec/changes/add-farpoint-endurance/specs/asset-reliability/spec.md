# Asset reliability

## Purpose

Make reliability a consequence of equipment history, environmental exposure and maintenance choices rather than a sequence of scripted emergencies.

## ADDED Requirements

### Requirement: Accumulated use affects serviceability
Every maintainable item SHALL retain applicable operating hours, starts, throughput, launch, landing, latch and pressure cycles, thermal and radiation exposure, fatigue, interventions and certified operating limits. Degradation MUST change measurable performance, margins or failure risk. A change of owner, location, name or assignment MUST NOT reset wear.

#### Scenario: A heavily used tanker
- **WHEN** otherwise matched vehicles undergo different numbers of starts, hot restarts, loaded dockings and deep battery cycles
- **THEN** maintenance status and remaining margins reflect their own use, including after transferring a worn engine to the other hull

#### Scenario: Production creates a supply problem
- **WHEN** increased refinery duty pushes a pump through a wear threshold and reduces actual throughput
- **THEN** subsequent deliveries use the reduced output and existing obligations can become late without a scripted shipment failure

### Requirement: Hazards have causes and scope
The world SHALL combine component-specific deterioration with reproducible shared stresses, including regional storms, local dust, equipment-batch defects and geometric communications loss. Effects MUST depend on location, exposure, equipment and mitigation. A common event MUST NOT imply identical damage or advance unrelated hazard histories.

#### Scenario: Same storm, different protections
- **WHEN** matched worlds encounter a storm and only one operator placed exposed equipment in a protective state
- **THEN** the external storm time and intensity agree, damage follows actual exposure, and unrelated equipment does not receive different hazards just because that operator performed additional work

#### Scenario: Common batch defect
- **WHEN** susceptible parts from one production batch are distributed among installations
- **THEN** triggering operating conditions can affect those parts across sites, while other batches are not affected by that defect merely because they share a location

### Requirement: Inspection is evidence, not prophecy
Operators SHALL be able to order inspections, trend readings, review service limits and estimate remaining life with uncertainty. Avionics, seals, filters, radiators, mining machinery, solar generation and propulsion MUST present symptoms appropriate to the affected function. Restricted views MUST NOT expose latent defects, exact unobserved condition or future random failure times.

#### Scenario: Incomplete diagnosis
- **WHEN** a distant installation shows declining production during a communications gap
- **THEN** ground can inspect only previously received measurements and their age until new telemetry or an inspection report arrives; the decline alone does not reveal its hidden cause

### Requirement: Service competes for resources
Preventive work, corrective repair, replacement, overhaul, recovery and retirement SHALL require the relevant access, downtime, qualified labor or machinery, parts, power and post-work checks. Partial work MUST preserve actual changes and consumption. Repairs MUST restore only declared functions and limits; retired and lost assets MUST remain attributable.

#### Scenario: Two pumps and one replacement
- **WHEN** concurrent work orders require the same sole compatible replacement
- **THEN** at most one installation receives the part, the other can remain derated or unavailable, and the consumed part is not available to another repair

#### Scenario: Inspection after overhaul
- **WHEN** a repaired pump passes its rated check but the original radiator still fails its limit
- **THEN** the pump's documented capability returns without clearing the radiator fault or erasing prior operating history
