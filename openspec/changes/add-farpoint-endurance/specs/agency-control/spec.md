# Agency control

## Purpose

Expose long-term operations to headless solo or specialist controllers without granting perfect information, privileged solvers or powers outside their assignments.

## ADDED Requirements

### Requirement: Assignment-scoped MCP
The host SHALL bind a campaign controller to one world, identity, role and authority interval. Discovery, handbook, tools, resources, error messages, citations and follow-up cursors MUST respect that assignment. Invalid or conflicting assignments MUST fail closed. A restricted controller MUST NOT have access to unrestricted flight, operator, preview, other campaigns, internal scores or undisclosed simulation state.

#### Scenario: Wrong session
- **WHEN** an assigned controller asks for another world's inventory or supplies a cursor obtained under a different visibility scope
- **THEN** the request is refused without revealing that world's contents, truth, events or identifiers

#### Scenario: Remote work during blackout
- **WHEN** ground schedules a repair while the affected station cannot receive it
- **THEN** the tool confirms only the ground intent and subsequent known radio milestones; the station cannot perform that order before receipt and ground cannot assert completion before a report

### Requirement: Compact operational interface
The agency SHALL provide scoped discovery of briefing, asset, inventory, history, planning, procurement, reservation, work, shipment, assignment, procedure, scheduling, knowledge, forecast, watch, advancement, messaging, authorization and handover actions alongside applicable low-level flight controls. Reads MUST be bounded, paginated and explicit about revision, timing, units and omissions. Mutations MUST give recoverable structured dispositions.

#### Scenario: Cold start on a large fleet
- **WHEN** a newly assigned controller requests the default `agency_briefing` for 128 craft and active facilities
- **THEN** the structured body is at most 8,192 UTF-8 bytes and prioritizes essential deficits, upcoming deadlines, pending approvals, stale reports and ownership, with stable drill-down references and omitted counts

#### Scenario: Ambiguous completion
- **WHEN** a partial advance or interrupted work order returns
- **THEN** the reader can distinguish accepted, pending, partially completed, rejected and confirmed work and identify the last committed progress and safe next request without blindly resubmitting

### Requirement: Delegated decisions
The system SHALL support solo, peer and director-led operation. Responsibilities MUST cover direction, planning, dynamics, fleet, logistics, infrastructure, engineering, science and safety. Ownership, explicit time-limited delegation, spending and risk thresholds, independent approval and recorded emergency powers MUST constrain manual commands and every reachable branch of automation.

#### Scenario: Independent approval
- **WHEN** a logistics officer proposes a shipment exceeding their delegated expenditure
- **THEN** it remains pending without commitment until a distinct authorized reviewer approves its exact terms; changed terms invalidate the approval and the proposer cannot self-approve

#### Scenario: Hidden route branch
- **WHEN** an actor without transfer authority registers a nominally harmless program whose recovery path transfers restricted stock
- **THEN** authorization fails before scheduling, even if normal flight would never reach that path

#### Scenario: Narrow emergency authority
- **WHEN** the safety officer suspends an unsafe launch
- **THEN** the suspension is attributed and distributed to those affected, and it does not authorize that officer to redirect cargo or spend ordinary funds

### Requirement: Organizational continuity
The system SHALL support shared and directed messages, versioned decisions and a durable handover of scope, outstanding commitments, evidence, known risks and pending receipts. An expired holder MUST lose new-write authority. Earlier accepted orders continue under their recorded validity unless separately cancelled. The host MUST be able to replace a controller without sharing private model context.

#### Scenario: Successor at the console
- **WHEN** a director is replaced while a burn acknowledgement is in flight
- **THEN** the successor sees the original intent, known status, rationale, active watches, pending reviews and evidence references, receives the original acknowledgement once and can continue without duplicating the burn
- **AND** the former director cannot commit new orders through a still-open connection

#### Scenario: Conflicting assignments
- **WHEN** two actors attempt to commit the same vehicle to simultaneous journeys
- **THEN** only one assignment is confirmed and the other receives a conflict tied to the permitted ownership and commitment records
