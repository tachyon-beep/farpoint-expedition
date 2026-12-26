# Vehicle fabrication

## Purpose

Make the arrangement, manufacture and service history of physical parts determine what an agency can build, operate and recover.

## ADDED Requirements

### Requirement: Versioned engineering drawings
An agency SHALL compose, validate, quote and revise reusable drawings with typed attachments, adapters, mounts, tanks, propulsion, payload limits, release groups, moving equipment and independent resource paths. Validation MUST identify offending interfaces, unsupported structural loops, disconnected parts, collisions and inconsistent units without consuming material. Released revisions MUST be immutable.

#### Scenario: An adapter makes a payload feasible
- **WHEN** the agency replaces an incompatible interface with a rated adapter and revises a production drawing
- **THEN** the new quote includes its cost, offset, mass and limits; earlier orders and built hulls remain on the original revision

### Requirement: Topology affects flight and failure
Installed geometry, distributed wet mass and deployment state SHALL determine centre of mass, inertia, thrust and control moments, loading and heat paths. Loads MUST propagate through attachments under thrust and contact. Overload or fatigue MUST affect the relevant path, with separation or loss of function accounted for physically, not a generic craft penalty.

#### Scenario: Identical parts are mounted differently
- **WHEN** two assemblies carry equal masses with symmetric and offset engines under the same thrust command
- **THEN** the measured torques and attachment loads reflect the different moment arms; reinforcing the weak mount can prevent failure without removing the steering demand

#### Scenario: A moving joint loses power
- **WHEN** a panel or boom stops partway because of a travel limit, obstruction or loss of power
- **THEN** the actual joint pose, latch state, consumed energy and changed load, generation or clearance persist across a save, rather than snapping to the requested pose

### Requirement: Routed services and isolation
A vehicle SHALL support independently isolatable plumbing, crossfeed, electrical buses and thermal paths with rated flow, direction and loss. Connected capacity, not a global stock total, SHALL limit consumers. A loop MUST NOT multiply power or material; closing one path MUST leave unrelated paths available.

#### Scenario: A full tank is isolated from the firing engine
- **WHEN** an engine drains its accessible tank while another remains behind a closed valve
- **THEN** thrust stops at starvation, the isolated tank retains its mass and restart requires a valid path and the normal ignition conditions

#### Scenario: A payload fault is isolated
- **WHEN** a cross-tie opens to protect flight avionics from a failed payload circuit
- **THEN** the remaining buses and cooling loops follow their actual paths, heat and storage limits, and damage remains until serviced

### Requirement: Finite production and commissioning
Surface and orbital yards SHALL fabricate serialized parts and multiple hulls from a released drawing using available materials, labor or qualified robotics, tooling, bays, power and elapsed time. Work in progress, rejected parts and waste MUST be traceable. Only accepted assemblies provide operational capacity. Quotes and plans MUST NOT reserve or duplicate stock.

#### Scenario: A production run is interrupted
- **WHEN** the first of two sister ships passes acceptance and an outage interrupts the second hull
- **THEN** only the first can dispatch; remaining work, unique serials, paid costs and committed inputs survive restart and resumption without a second debit

#### Scenario: An orbital yard lacks a delivered component
- **WHEN** the required engine is still aboard an inbound freighter
- **THEN** it cannot be installed until a compatible physical transfer completes; its mass leaves its prior custodian exactly once

### Requirement: Assembly, reuse and retirement
A workshop SHALL support joining, disassembly, propulsion exchange, reconfiguration, cannibalization and salvage, subject to physical access, isolation, capacity and acceptance tests. Reused parts MUST retain serial, damage, exposure, technology revision and residual contents. A scrapped part MUST NOT be installed again. A refit MUST invalidate affected performance and qualification claims.

#### Scenario: An engine is stripped from a grounded vehicle
- **WHEN** a crew installs that engine on a second vehicle and salvages the donor structure
- **THEN** only the recipient can use the engine after test, its existing wear remains, the donor cannot depart and the ledger balances installed mass, recovered stock and waste without duplicating fuel or certification
