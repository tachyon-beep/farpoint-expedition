# Survey intelligence

## Purpose

Make discovery a physical investment and let an agency navigate with measured, revisable knowledge rather than an operator's copy of the universe.

## ADDED Requirements

### Requirement: Incomplete but usable initial chart
The agency SHALL receive the home reference, time and unit conventions, instrument capabilities, approximate observable targets and enough initial constraints to plan reconnaissance. Unknown masses, atmospheric profiles, surface relief, hazards and reserves MUST NOT be supplied as exact constants through catalogues, suggested sites, derived flight values or command validation.

#### Scenario: Identical initial evidence over different geology
- **WHEN** two candidate sites differ in hidden deposit depth but have identical available observations
- **THEN** the chart, feasible public query ranges, cost quotes, error responses and plots give the same information until a distinguishing measurement is delivered

### Requirement: Evidence comes from physical observations
The agency SHALL be able to acquire tracking arcs for mass and orbit, occultation and probe measurements for atmosphere, radar or imagery for terrain, spectra and sampled assays for composition, drilling for yield and time series for radiation. Acquisition MUST account for equipment, geometry, exposure, power, storage and transmission. A repeat read MUST NOT create another sample.

#### Scenario: A probe records a profile behind a planet
- **WHEN** the instrument completes a profile during a blackout with sufficient local storage
- **THEN** the onboard controller can use the measured profile, ground retains its prior estimate and only a later delivered record updates the ground chart

#### Scenario: A promising spectrum is not a reserve
- **WHEN** spectral evidence suggests ice but a drilled sample finds poor recovery
- **THEN** the site record preserves both footprints, methods and results, and no saleable inventory appears until material is physically extracted and stored

### Requirement: Estimates carry uncertainty and lineage
Each estimate SHALL expose units, frame or footprint, observation and receipt epochs, source IDs, calibration, resolution, uncertainty semantics and validity. The system MUST preserve superseded estimates and contradictions, handle correlated or duplicate observations without false confidence and distinguish authored hypotheses from measurements. Missing observations MUST NOT become zero-valued measurements.

#### Scenario: A faulty instrument disagrees with an earlier survey
- **WHEN** a recalibrated instrument contradicts a repeated biased scan
- **THEN** the agency can compare original and revised estimates, recover which evidence informed an earlier plan and see that replaying the biased packet did not narrow uncertainty

### Requirement: Informed risk remains the agent's choice
An agency SHALL be able to survey further, compare candidate trajectories and sites using known data, or commit under declared uncertainty. Safety rules MUST NOT evaluate a proposed decision against hidden truth in a ground preview. Actual local execution MUST use true conditions and return evidence through normal channels.

#### Scenario: A direct landing trades risk for time
- **WHEN** one pilot commits to an uncertain landing area and another pays for radar mapping and diverts
- **THEN** each pays its actual time and resource costs, touchdown depends on the actual site and vehicle, and neither is rewarded simply for selecting a survey action
