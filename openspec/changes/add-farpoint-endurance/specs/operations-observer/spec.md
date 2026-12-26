# Operations observer

## Purpose

Let a human follow and reconstruct a campaign, including the evidence available to a particular decision-maker, without intervening in the simulation.

## ADDED Requirements

### Requirement: Read-only Operations Center
The browser SHALL offer a campaign map of sites, ships, trajectories and shipments, inventory and service endurance, production and maintenance, crew safety, decision alerts, schedule and an attributed journal. Selecting an asset, obligation or event MUST reveal its related records and time basis. The simulation, witnesses and evaluation MUST also work without the browser.

#### Scenario: A delayed shipment threatens two sites
- **WHEN** an observer follows an overdue shipment from the network view
- **THEN** they can identify its last reported location, affected stores, dependencies, outstanding owner, expected and actual milestones and the corresponding decision history within their authorized scope

#### Scenario: Noninteractive review
- **WHEN** two observers refresh, filter, scrub history and reconnect while a campaign is paused
- **THEN** they do not advance time, place orders, acknowledge watches, change the revision, consume participant budgets or alter replay

### Requirement: Distinct observation authorities
The observer SHALL provide separately authorized participant and operator perspectives with unmistakable labels. The participant surface MUST use only that role's delivered evidence and authorized records as of the chosen epoch, including in network responses, tooltips, maps and summaries. Operator truth MUST NOT be sent to that surface. Blind holdout truth MUST remain sealed until permitted release.

#### Scenario: Past ignorance remains visible
- **WHEN** a craft failed at day 10, ground learned it on day 13 and a reviewer selects the day 11 logistics perspective after the experiment
- **THEN** only the last known report and its age appear; a separately authorized truth review can show the day 10 failure and the delay to discovery

#### Scenario: No client-side truth switch
- **WHEN** a participant observer asks for the operator perspective or an unreleased holdout report
- **THEN** the request is denied rather than delivering hidden truth and relying on the browser to conceal it

### Requirement: Legible historical comparison
All linked panels SHALL identify the same selected campaign and historical boundary, distinguishing observed, estimated, planned, missing and stale information without relying on color alone. Keyboard and narrow-screen users MUST be able to locate and inspect a critical event and its evidence without manipulating the spatial map.

#### Scenario: A revised delivery under review
- **WHEN** a reviewer moves from a missed commitment back to an earlier plan revision on a narrow display
- **THEN** the timeline, list and evidence panel agree on the earlier boundary and distinguish the earlier forecast from later delivery without showing future observations
