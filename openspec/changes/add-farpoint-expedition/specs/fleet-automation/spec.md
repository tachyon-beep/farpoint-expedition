# Fleet automation

## Purpose

Let agencies engineer, qualify and maintain autonomous services instead of manually supervising every flight or relying on guaranteed delivery commands.

## ADDED Requirements

### Requirement: Bounded local authority
An agency SHALL author, upload, inspect, disable and replace versioned controllers with named owner, local executor, allowed actions and targets, spending and reserve bounds, validity, trigger and failure behavior. Evaluation MUST use local observations and received records, enforce bounded computation, memory, dispatch and communications and expose no arbitrary code, external calls, privileged truth or implicit delegation.

#### Scenario: A local policy tries to expand its authority
- **WHEN** a controller authorized to refuel its own carrier requests an unrelated transfer, changes its cap or attempts an unbounded execution loop
- **THEN** it cannot expand its grant, spend the protected stock or stall the world; the refusal or resource-limit stop is recorded with the policy version and cause

#### Scenario: Authority changes during a blackout
- **WHEN** the author leaves office after installation and a replacement is transmitted but not received
- **THEN** the local controller continues only under its original unexpired mandate, a ground edit has no instantaneous remote effect and the successor can discover outstanding versions from received records

### Requirement: Feedback-driven flight
Controllers SHALL support ascent, staging, electric propulsion, rendezvous, physical docking, site selection, diversion, descent and local emergency responses using timed, quality-marked inputs. Commands MUST contend for actual actuators. Feedback credit MUST require distinct fresh readings that change effective control on different cycles, not a read, an overwritten write or a delayed open-loop action.

#### Scenario: A landing must divert
- **WHEN** new radar evidence contradicts the planned landing site after communications close
- **THEN** an authorized policy can change the target and thrust using available observations and fuel, and only an actual safe landing at the selected site counts

#### Scenario: A stale observation cannot prove feedback
- **WHEN** a controller replays a stored sample across two throttle settings or its commands never reach the actuator
- **THEN** the execution history distinguishes requested from effective settings and grants no closed-loop credit

### Requirement: Autonomous service and arbitration
Bounded policies SHALL support station keeping, loading, unloading, dispatch, inventory management, condition-based servicing and emergency isolation. Ordinary permissions, physical eligibility, reviews and reserves MUST apply at execution. Simultaneous manual, safety and automatic actions MUST have deterministic priority and cannot spend the same resource twice.

#### Scenario: Two policies want one replacement
- **WHEN** a preventive order and an emergency procedure claim the same pump at a shared boundary
- **THEN** safety and existing commitments resolve according to the published priority, one order obtains the part and the other receives an actionable disposition without a duplicate reservation

### Requirement: Qualification is conditional evidence
A bounded test authorization SHALL permit a supervised demonstration before qualification. Production dispatch MUST require the declared number of distinct successful physical trials, accepted evidence and current compliance with a versioned envelope covering configuration, policy, payload, environment, health, uncertainty, route and reserve. Proof MUST NOT come from a preview, duplicated evidence or an unrelated design.

#### Scenario: A carrier earns a restricted envelope
- **WHEN** the trial contract specifies three varied successful flights at 2–8 t payload, at most 18 m/s crosswind and 75 m uncertainty, at least 92 percent engine health and 450 m/s reserve
- **THEN** three qualifying flights can establish that envelope; two plus a duplicate cannot, exact inclusive limits are accepted and an excess or unknown critical reading prevents routine dispatch

#### Scenario: Qualification is not immunity
- **WHEN** a previously valid carrier drifts outside the approved limits after dispatch
- **THEN** new evidence invokes the authorized response or safe stop and ordinary physical failure remains possible; revocation does not undo an executed maneuver

### Requirement: Controller lifecycle and incident trace
Refit, changed software, degraded equipment or a revised environment SHALL invalidate affected qualifications until relevant evidence is renewed. An interrupted controller MUST preserve its accepted actions, pending receipts and charge accounting and obey its documented reset or resume policy. Retain bounded, attributable evidence of samples, decisions, outputs, refusals and interventions for incident review.

#### Scenario: A reset follows an unacknowledged unload
- **WHEN** a brownout occurs after a transfer commits but before the acknowledgment is delivered, and the host also restarts
- **THEN** the controller cannot duplicate the unload, replay matches the original outcome and operators can distinguish local execution, reset, recovery and later receipt

#### Scenario: An engine is replaced between flights
- **WHEN** a replacement changes thrust and ignition limits but does not change an isolated inventory policy
- **THEN** flight dispatch needs relevant requalification, unrelated approval remains valid and the historic certificate and reason for invalidation remain inspectable
