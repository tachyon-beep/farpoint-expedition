# Incident investigation

## Purpose

Give human reviewers a read-only way to reconstruct losses, inspect operational decisions and compare alternatives without revealing truth to participants.

## ADDED Requirements

### Requirement: Two independent perspectives
The Operations Center SHALL provide a role-bound historical evidence view and a separately authorized physical review. The first MUST expose only information available to the selected desk and occupant at the chosen committed boundary. Unreleased holdout truth, other arms and privileged reports MUST be inaccessible, including through downloaded assets, cached responses, links and metadata.

#### Scenario: An invisible failure occurs before the shift changes
- **WHEN** equipment fails, a successor takes over and the first evidence arrives later
- **THEN** the first occupant's earlier view continues to show the last valid report and its age, the successor learns the fault only on receipt, and the released operator view shows all three times and the responsible grants

### Requirement: Linked, accessible operational views
A reviewer SHALL navigate a three-dimensional system, trajectories and uncertainty, supply chains, inventory and exhaustion forecasts, hardware schematics and condition, responsibilities and pending decisions at a common selected epoch. The interface MUST distinguish estimate, plan, observation and execution, offer an accessible non-3D representation and remain usable on narrow screens without relying on color alone.

#### Scenario: A user investigates a low-reserve alert
- **WHEN** the user selects the alert in a settlement and follows the inbound carrier to a defective component
- **THEN** the linked views retain campaign, time and perspective, label forecast assumptions, distinguish reserved from usable stock and expose the same relevant records through keyboard-accessible lists

#### Scenario: A thin client cannot render the system
- **WHEN** 3D rendering is unavailable or the user switches to the compact view
- **THEN** body, trajectory, uncertainty, supply, vehicle and incident details remain navigable without altering campaign state

### Requirement: Reconstructible incident evidence
A reviewer SHALL be able to follow recorded dependencies from a service loss to physical onset, measurements, transmissions, earliest delivered warning, duty assignments, proposals, approvals, interventions, execution, receipts and missed deadlines. Show units, source identities and gaps. Distinguish recorded constraints and causal links from chronology, inference and operator commentary.

#### Scenario: Power fails on day 742
- **WHEN** an evaluator traces the power loss through a worn component, a pending replacement and a missed delivery
- **THEN** the investigator identifies when the relevant desks could first know, the remaining response interval, who could authorize each action and which resource or commitment blocked execution; absent evidence is not treated as proof of neglect

### Requirement: Matched and counterfactual review
After release the operator SHALL align matched histories by elapsed time or a named event, preserving missing and failed cases. A claimed viable alternative MUST have an admissible replay from the earlier decision boundary with its information, authority, physical and cost constraints. Label diagnostic branches separately; a failed search MUST NOT establish impossibility or change a scored result.

#### Scenario: One arm did not make the second launch
- **WHEN** a reviewer aligns on that launch and then examines an alternate use of a spare in a private replay
- **THEN** the missing launch is explicit, the comparison offers an elapsed-time alignment and the replay identifies the changed decision and downstream effects without replacing either assignment

### Requirement: Observation is passive
Opening, filtering, seeking, comparing or reconnecting the observer MUST NOT advance time, acknowledge events, authorize activity, consume attempts, alter evidence, start a diagnostic branch or affect replay. Historical selection SHALL use committed revisions and expose which revision corresponds to a requested time.

#### Scenario: Several decisions share a timestamp
- **WHEN** a reviewer selects an earlier revision at that time, then reloads while the campaign advances elsewhere
- **THEN** the displayed records remain pinned to that revision, no later decision leaks in and the campaign history contains no observer intervention
