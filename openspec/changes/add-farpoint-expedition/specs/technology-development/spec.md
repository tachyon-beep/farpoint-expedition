# Technology development

## Purpose

Make technical advances depend on relevant knowledge, experiments, production capability and field performance rather than a generic science balance.

## ADDED Requirements

### Requirement: Research addresses a measurable claim
An agency SHALL register a claim, target application, observable prediction, test conditions, reference or control, acceptance limit and evidence sources before a qualifying trial. Trials MUST consume the required staff, hardware, specimens, facilities, energy and time. Revisions after observing results create a new claim and cannot retroactively change a verdict.

#### Scenario: A promising trial misses its stated threshold
- **WHEN** a new radiator improves cooling but falls short of the predeclared acceptance limit
- **THEN** the measured partial improvement, uncertainty and cost remain usable for design work, the original claim fails and a weaker threshold requires fresh validation

### Requirement: Application-specific evidence
The research catalogue SHALL support distinct paths for atmospheric entry materials, solar generation, propulsion, local propellant, long-duration habitation and autonomous landing. Each MUST bind prerequisites, relevant observations, equipment, uncertainty and independent validation to a measurable performance effect. Basic reconnaissance, construction and trials MUST be possible without circular prerequisites.

#### Scenario: Entry materials and solar generation
- **WHEN** an agency presents atmospheric profiles, heat exposure tests and flight results for an entry system but has not tested a new solar material under environmental exposure
- **THEN** the entry claim can be evaluated against heat and mass loss, but its evidence cannot establish generation or degradation performance of the array

#### Scenario: Engines and locally produced propellant
- **WHEN** static firing and endurance evidence establish thrust and restart limits but a local production process lacks an assay or refinery acceptance
- **THEN** propulsion results apply to the tested input, and local fuel compatibility and recoverable yield require their own feedstock and process evidence

#### Scenario: Habitation and landing automation
- **WHEN** a crew demonstrates recycling over sustained occupied duty and a landing controller is tested only over a known flat pad
- **THEN** measured consumable demand can support the habitation claim, but extension to uncertain terrain requires mapped conditions, navigation calibration and controlled landing trials

### Requirement: Quality and negative evidence
A trial SHALL distinguish supported, contradicted, inconclusive and interrupted claims, retain failed and conflicting measurements, and describe applicability and confidence. Repeated reads, recycled samples and repeated playback of a single flight MUST NOT meet independent replication requirements. An unreceived field result MUST NOT unlock ground production.

#### Scenario: An experiment returns late
- **WHEN** an instrument records an unexpected failure during blackout while ground holds only earlier success reports
- **THEN** the original readings remain attributable to their instruments and epochs, ground cannot credit undelivered results and the received contradiction triggers the documented review rather than disappearing

### Requirement: Development, manufacture and adoption are separate
An accepted result SHALL enable a versioned candidate process with known material, labor, tooling, performance, maintenance and reliability trade-offs. Production and installation MUST require physical capacity, parts, commissioning and applicable requalification. Existing designs and installed serials MUST retain their actual properties until modified; earlier safe variants remain selectable.

#### Scenario: A lighter design proves less reliable
- **WHEN** the first field units improve payload but fail earlier than the mature equivalent
- **THEN** reliability evidence follows the affected revision, the agency can suspend production, inspect or refit those units and manufacture a proven alternative without erasing losses or changing unrelated hardware
