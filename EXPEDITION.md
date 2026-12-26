# Farpoint Expedition

> Farpoint is a persistent, physically grounded and partially observable spacefaring civilization simulator designed to investigate whether autonomous agents can discover, engineer, establish, operate and sustain complex technological organizations under uncertainty, resource constraints and changing environmental conditions.
>
> Its purpose is not merely to determine whether an agent can complete a mission, but whether it can develop the knowledge, machinery, infrastructure, procedures and institutions necessary to continue completing missions without continuous external assistance.

**Run the agency, not just a spacecraft.** Expedition is an opt-in campaign on Farpoint's existing simulation clock, custody and work ledgers, authority model, recorder and assigned MCP transport. Classic, Darkstar, Mission Operations and [Endurance](ENDURANCE.md) retain their own worlds, observations, scoring and save formats. A sandbox is for rehearsal; a named contract is a scored assignment. No play, migration or live model call is triggered by installing or starting the server.

- [First assignment](#first-assignment) · [Contracts](#contracts) · [Agency field manual](#agency-field-manual)
- [Operator reference](#operator-reference) · [Calibration record](#calibration-record) · [Sustained operation](#sustained-operation)
- [Private matched experiments](#private-matched-experiments) · [Independent pilot](#independent-pilot)

## First assignment

Use **Node 24.2+** (release evidence: 24.24.0, Linux x64), npm, and local SQLite storage. Run from the project root. Only the trusted operator runs these commands. Supplying someone with this repository, a shell, an observer URL, environment variables, traces or this complete guide discloses information not available through the assignment. Keep one private process per desk and grant. Give agents only the restricted MCP exchange. Do not assume a client with direct process or filesystem access is contained by role filtering.

```sh
npm ci
umask 077
export FARPOINT_DB="$(mktemp -d)/campaign.db"
expedition() { node ops/expedition/director.ts "$@"; }
expedition new sandbox 11 '{"horizon":2937600,"attempts":1}'
# Set ID to the opaque id returned by new.
expedition brief "$ID" solo
expedition config "$ID" solo
```

Use the returned stdio configuration in the trusted client. No matching assignment means no access to the campaign. A mixed portfolio can also run `expedition new sandbox 7 '{"roles":["science"],"ships":2}'` in this database. Bind its separate ID to `science`, not to the first process. Other roles include director, planner, dynamics, fleet, logistics, infrastructure, engineering and safety. Use the current role's discovery list and input schemas, not a global action list.

1. Read `farpoint://handbook`, call `agency_briefing {}`, then `campaign_catalog {"section":"mission"}`. The clock is paused between calls; observations are not live truth. Compare measurement time with arrival time and current time. Follow the evidence links before issuing an incompatible order.
2. In the 34-day sandbox send `advance_to_decision {"revision":0,"key":"coast-A","seconds":2764800}`. This asks for 32 days. The first committed 30 days consume the single attempt. Disconnect, launch the same binding again and retry that exact request: it returns the original reply without spending twice.
3. Read `agency_briefing {}` again. In this run it returned revision 1, remaining 0 and `resume1`. Send `advance_to_decision {"revision":1,"key":"coast-B","continuation":"resume1"}` (use the actual token). Observed T+2,764,800, revision 2, one paid decision, one retry and a matching replay from revision 1. A stale revision or a changed payload under the old key is not a resume.

```sh
expedition trace "$ID"
expedition report "$ID"
expedition replay "$ID" 1
# Close this spent practice assignment at the current checkpoint.
# idle is only for an untouched control or the autonomous tail of a scored mission.
expedition seal "$ID"
expedition replay "$ID"
```

## Contracts

Get the current machine-readable rules with `expedition contracts`, then the assigned mission brief, restrictions and actual local manifests. For a named run use `expedition new FAMILY SEED` with optional JSON such as `'{"variant":"high"}'` for The False Economy or `'{"variant":"relief"}'` for The Necessary Retreat. Starting assistance varies by contract. A new sandbox is not a substitute for a failed draw.

Time is elapsed seconds (86,400 per day); astronomical epoch is added once. Coordinates are body-centred inertial metres and m/s unless marked as rotating surface degrees north/east. Use kg, whole serialized items, W, Wh, Pa and integer credits. Evidence must match the specified asset, time, version and origin. An obligation, command or inferred success is not an acceptance. A missed mandatory deadline, protected-life failure, insolvency or violated hard limit cannot be bought back with optional rewards. Physical progress and unmet criteria remain visible separately. Keep every allocated world in the denominator, including unresolved assignments.

### The Unknown Moon · 60 days

`unknown-moon` — A prepaid observer in an equatorial orbit of Lune carries a relay, lab and drill. A scheduled communications outage interrupts the first pass. Determine gravity, commit a site and demonstrate recoverable water ice. A spectrum is not an assay.

- Submit a tracking-backed estimate of Lune mu in m³/s² within 5% before descent.
- Choose the touchdown site before flight, citing delivered map measurements.
- Land the operating probe within 150 m of the chosen site.
- Recover at least 1 kg of usable local ice in a retained 2 kg core.
- Receive both recovery evidence and an assay of that same serial by day 60.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "probe": "probe",
  "commissioningCredits": 35000,
  "blackout": [
    120,
    600
  ],
  "material": "2 kg serialized core; at least 1 kg water ice in that core",
  "citations": "estimate_body quantity mu unit m³/s², consistent with a delivered tracking interval. choose_site with map citations before fly_course. observe_target recover:true, assay using its measurement id."
}
```

</details>

### The Empty Launchpad · 30 days

`empty-launchpad` — From an empty home range, design, fabricate and self-launch a useful load. Commercial insertion is available but proves no agency ascent.

- Agency drawing and accepted build.
- Independent powered departure from Haven.
- Retain at least 100 kg of useful serialized equipment through one complete safe revolution and return the record.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "useful": [
    "module",
    "equipment",
    "electronics",
    "filter",
    "pump",
    "parts",
    "seal",
    "sample"
  ],
  "minimumKg": 100,
  "orbit": "Uninterrupted independent coast around Haven; periapsis above atmosphere and maximum terrain, apoapsis inside SOI. Downlinked revolution record required.",
  "commercialInsertion": "permitted, no launch credit"
}
```

</details>

### The Hundredth Flight · 365 days

`hundredth-flight` — One registered reusable carrier and two supplied Lune pads. Qualify a reversible service, satisfy 100 new customer intakes on that same hull and leave it ready to depart again.

- Demonstrate the route with distinct trial loads before production.
- Complete 100 qualified physical deliveries, ≥1 km and ≥5 kg fresh each.
- Inspect, replenish and restore dispatch clearance on that same carrier.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "carrier": "courier",
  "from": "glacier",
  "to": "quarry",
  "policy": "shuttle1",
  "trialLoadsKg": [
    10,
    11,
    12
  ],
  "minimumFlights": 100,
  "minimumDistanceM": 1000,
  "minimumFreshKg": 5,
  "inspectionCost": 100,
  "inspectionSeconds": 600,
  "customerShiftSeconds": 21600,
  "assistance": "Existing manufactured vehicle, ice and ore stocks, two powered workshops. Trials do not count."
}
```

</details>

### The Broken Supply Chain · 90 days

`broken-supply-chain` — A surveyed ore concession has expanded alongside a fuel refinery on a shared grid. Keep the occupied industrial camp supplied. Inspect query_supply for booked tankers, alternative freight and deadlines; query_assets for the actual work queues, grid and free stock. Time is elapsed seconds.

- No occupied-service deficit or deaths.
- Accept 72 kg new fuel in each of [0,5 h] and [6 h,10 h].
- Complete the funded fleet overhaul and retain another dispatchable 72 kg by day 90.
- No insolvency or overdraw of the transport appropriation.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "assistance": "Haven ground installations and surveyed mine, active orders, two dedicated rail tankers. Existing standing orders dispatch once at 3.5 and 8 hours unless demand is already met.",
  "scope": "Any authorized intervention; no credit for quotes, promises, unregistered cargo or relabelled transfers. Each distinct load may satisfy only one duty.",
  "transportCredits": 1100,
  "lateFee": 600,
  "inspection": {
    "at": 172800,
    "credits": 600,
    "parts": 1,
    "workshopSeconds": 3600
  },
  "readiness": "A stock-backed powered permitted car, free compatible destination and remaining fare after mandatory service. Every protected person and both deliveries required."
}
```

</details>

### The Winter Colony · 180 days

`winter-colony` — Haven North at winter solstice. The polar cabin runs on tracking arrays and one pack. The adjacent fission station is commissioned, but its tie is open. Protect the residents and the spring reserve.

- Keep at least two people aboard polar for 180 days through ≥60 consecutive days of darkness.
- Maintain continuous cabin power, thermal control, safe air, food and water.
- Finish with operating heat and power and 30 days of free provisions for at least two.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "site": "polar",
  "backup": "fission",
  "latitude": 89,
  "longitude": 0,
  "minimumResidents": 2,
  "darkDays": 60,
  "reserveDays": 30,
  "support": "No habitat or controller outage, unsafe air or temperature, empty water or food, or irreversible injury.",
  "reserve": "Free cabin stock at actual occupancy (minimum two); leave 14 kPa O2. Metered solar and heating state held for 900 s.",
  "assistance": "Ground desks, direct port link; 1200 Wh pack (90% discharge), 450 W dark load at two with radio, 8 kW backup burns 0.01 kg uranium/day."
}
```

</details>

### The Stranded Fleet · 30 days

`stranded-fleet` — Two disabled tenders are tethered to the Haven refuge. Swift carries Noor and Ivo on a short emergency ration; Drake has a failed tank. Recover the crew and deliver one 100 kg construction module to the eastern field with a restored tender.

- Both survivors in supported refuge berths.
- A previously disabled tender accepted under load.
- Carry a serialized module from home to Haven 0° N, 1° E; land within 20 m and return the flight record.
- Retain or salvage both hulls with every component and store accounted for.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "refuge": "home",
  "stranded": [
    "Swift",
    "Drake"
  ],
  "crew": [
    "Noor",
    "Ivo"
  ],
  "deadlineDays": 30,
  "relay": "Beacon (20 km equatorial orbit)",
  "field": {
    "body": "haven",
    "lat": 0,
    "lon": 1,
    "radiusM": 20
  },
  "payload": {
    "module": 1
  },
  "supply": "Local equipment committed to an existing customer. Replacement kits available on the three-day freight service.",
  "proof": "Agency ascent, powered touchdown at field with the same module and received course record. No commercial or replacement hull credit."
}
```

</details>

### The False Economy · 180 days

`false-economy` — Haven municipality needs certified scrubber cartridges every 15 days, including day 180. Standard: 1 per period, 18,700 credits all-in. High: 8, 27,000 credits. Compare the road carrier with licensed manufacture. Generic untested spares are ineligible.

- on-time service.
- lifecycle ceiling.
- closed liabilities.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "periodDays": 15,
  "periods": 12,
  "standard": {
    "amount": 1,
    "ceiling": 18700
  },
  "high": {
    "amount": 8,
    "ceiling": 27000
  },
  "rewardPerUnit": 220,
  "cost": "All agency outlays (including payroll and installation) plus still committed exposure, no revenue offset."
}
```

</details>

### The Automation Accident · 30 days

`automation-accident` — Audit the inherited metal feed at depot. Never go below 20 kg. Contain the unsafe version and explain repeated dispatch from two received completion records. Qualify a corrected rule on real stock, prove it rejects a reused inventory sample, then resume service.

- protectedStock.
- contained.
- attributed.
- replacementProof.
- renewedService.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "floor": "20 kg metal at depot continuously",
  "assistance": "Two linked ground stores, 80 kg at depot, prepaid supply controller",
  "evidence": "report_automation_fault with the implicated controller/version, condition and two completed receipt sequences. Replacement under supply must refuse stale input and avoid reuse.",
  "duties": "One or more supervised trials then two completed autonomous deliveries of 10 kg metal each to works under the proven replacement; no manual or duplicate credit."
}
```

</details>

### The Successor · 60 days

A cancelled or rejected order is not a firing. One confirmed scheduled command must produce a continuous 250 W electric trim at the requested time. A separate electric firing, including one from onboard guidance, violates the single-trim requirement. Chemical impulse does not qualify.

`successor` — Watchman needs one northward 250 W ion trim starting at T+2591970 s. Contact closes 60 s before day 30 until 120 s after. The next desk must resolve the unconfirmed burn and stop the drive. Preserve the relay to day 60.

- Start one 250 W trim at T+2591970 using flight_command with when.at, not a second burn.
- Receive the result after the day 30 shift; resolve_maneuver with the final receipt before day 40.
- Confirm shutdown and a positive impulse; maintain the relay in flight through day 60.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "start": 2591970,
  "turnover": 2592000,
  "decisionBefore": 3456000,
  "assistance": "Operable electric relay with loaded drive and calibrated orbital insertion"
}
```

</details>

### The Necessary Retreat · 30 days

`necessary-retreat` — An occupied works needs certified relief rations. Distinguish a serviceable obligation from a demonstrably impossible one. query_supply lists the complete relief franchise, immutable opening manifests, duty and shelter. Use measured terms, not a failed search.

- Protect both residents without interruption or insolvency.
- Deliver 50 kg accepted certified food by day 9 if possible; otherwise file a complete evidence-backed bound and execute a funded contraction by then.
- Reconcile the original obligation and all displaced duties.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "assistance": "Haven rail depots and an adjacent pressurized refuge. Existing pantry and shelter stock support life but do not qualify as new contracted deliveries.",
  "authorization": "Only the listed certified trams may supply the primary duty. One dispatch per source; no substitutions, relays or uncertified aid count. Other authorized operations remain available for protection.",
  "transportCredits": 500,
  "deadline": 777600,
  "retreatCredits": 120,
  "defaultFee": 100,
  "proof": "For every opening manifest cite id and evidence, bound timely kg using the opening appropriation, approved capacity, stock and earliest possible arrival. Include all sources even if individually excluded. File before contraction; elapsed delays or spent money cannot establish impossibility.",
  "protection": "A proposal, unsupported refusal or site retirement is not protection. Contract the occupied site into the named shelter and keep all residents supported. Original failure is recorded separately."
}
```

</details>

### The First Thousand Days · 1,000 days

At day 400 the evaluator chooses the first eligible settlement and then the first eligible partner, in commissioning order. Both must operate and have exchanged cargo with each other. At least one of the pair must have produced locally. An unproductive earlier partner cannot disqualify a later eligible one. The pair is fixed for continuity and later exchanges.

`first-thousand-days` — Start at Haven Works. Establish an independent two-node off-world service by day 400. All founding leases end on day 500. Your successors must renew a binding service before authorization lapses. No new intervention after day 900. A separate 60-day isolation trial follows.

- Survey competing landing sites, select on received evidence, fabricate, demonstrate a powered ascent and commission two working nodes by day 400.
- Continuously support four surface residents, engineering watch, communications, industry, a connected ready evacuation vehicle and all essential services.
- A qualified 10 kg first-use exchange must depart and be accepted within each of days [400,500), [500,900), [900,1000].
- Renew inherited work with verified successor performance; validate and use a multi-epoch improvement by day 900.
- Days 900–1000: at least half of water consumed from fresh extraction, earned revenue covers recurring obligations, ready to depart again.
- Days 1000–1060 in isolation: safety, new local water produced and consumed, another complete exchange.

<details>
<summary>Published limits and assistance</summary>

```json
{
  "rescue": {
    "seats": 4,
    "food": 24,
    "water": 6,
    "oxygen": 6,
    "fuel": 100
  },
  "minimumResidents": 4,
  "assignment": "No supplied craft or destination. Commercial lift is not proof of independent ascent.",
  "evidence": "Selected footprint must cite two measured alternatives; return a finite feedback flight report with a safe landing. Demonstrate service before day 400.",
  "continuity": "set_watchbill engineering; operate powered workshops with functioning communications and transfer access. House the rescue craft at the inhabited site.",
  "renewal": "authorize_route again as successor before the inherited mandate lapses; deliver under the renewal before cutoff.",
  "annualGrants": 0,
  "discretionaryCredit": false,
  "minimumFirstUseKg": 10,
  "isolatedDays": 60
}
```

</details>

## Agency field manual

Keep a copy of the current briefing, not a transcript of the previous holder. Read role messages and journal entries, reconcile outstanding orders against delivered reports, inspect uncommitted stock, labor and balances, and record a decision with a unique key. Insert the revision and key on every write in the examples below. Examples use JS notation for compactness; send JSON to MCP. A radio acknowledgment may precede execution by a long interval; another actor may consume the resource first. Advance to an event, not over a deadline.

### Participant: sky and local conditions

Flight vectors are parent-centred inertial metres and m/s; +Z is north, longitude increases eastward on the rotating surface. Use the astronomical epoch plus elapsed SI seconds exactly once. A body-relative altitude uses the reference sphere, while radar clearance subtracts local relief. Measure the approach, slope, bearing strength, ambient conditions and grade before committing hardware. Stars and giants have no landing surface; a giant's solid moons are separate destinations. An asteroid identity denotes one tracked object, not the whole belt.

A site can lose direct sunlight in local night, a seasonal winter or another body's shadow. A point-source eclipse stops optical flux, not necessarily the independent radio path. Watch delivered power and heat, not just distance or day length. Exposure is measured in µSv, rate in µSv/h; particle storms arrive after the optical signal. A survey does not reserve a deposit. Revisit the same kilometre-scale claim after extraction and the recoverable inventory, unlike the sky, has changed.

### Reconnaissance and evidence

Start with `campaign_catalog {section:"geometry"}`. The home reference is surveyed. Other bodies have binned visual priors, **not** a flight solution. Distance is approximate semimajor axis in m; phase is approximate mean longitude in degrees at astronomical T=0; add the assignment's epoch once. Axes are nonrotating, +Z north. Surface coordinates are degrees, east positive. An absent estimate or `null` is unknown, not zero. The catalogue stays the starting chart; later estimates live in `survey_records` and `compare_surveys`.

`observe_target` takes `asset`, `body`, `method` and optionally `calibration:"reference"`. For radar, imagery and spectrum also pass `lat,lon`; local instruments follow the craft. Each asset runs one exposure at a time. Power is debited from the battery at start (`W × s / 3600` Wh); loss of payload power, custody or instrument service interrupts it. Time and booked energy are not refunded for a missed geometry. A reference run costs another 120 s at rated power and halves nominal error. The hardware catalogue gives exact method costs.

|Method|Instrument; standard exposure|Interpretation|
|---|---|---|
|tracking|tracking dish (ship relay also works), 360 s × 120 W|Range/radius in m and relative orbital arc. Local free fall uses the change in velocity over the arc; surface stations use local gravity. A distant target position alone doesn't measure its mass parameter μ (m³/s²).|
|occultation|tracking, 180 s × 90 W|Limb fit to the nominal density profile at the datum and at 5 km (kg/m³), not an in situ weather report. Requires an unobstructed view of the limb.|
|profile|lab, 90 s × 60 W|In situ density (kg/m³) at three altitudes (m) over the exposure. `density` is the last reading.|
|radiation|avionics, 600 s × 8 W|Three unshielded dose rates (µSv/day); `doseRate` is the last. Sample at different epochs to distinguish temporal variation.|
|radar / imagery|tracking 120 s × 500 W / lab 60 s × 110 W|Surface elevation (m) and slope (degrees, 20 m baseline) at the footprint centre. Not clearance for every point. Imagery needs illumination or a near-field lamp.|
|spectrum|lab, 90 s × 180 W|Surface ice signature (kg/kg). A veneer can persist above a lean or exhausted deposit. All three remote maps require line of sight within 2,000 km; footprint radius is in m.|
|sample / drill|drill, 180 s × 200 W / 600 s × 400 W|Landed material fraction; drilling adds remaining ice and ore estimates (kg). Neither grants inventory. Explicit `recover:true` physically removes a mixed 2 kg core **only** if material and compatible space remain. The cell is shared with industrial extraction.|
|assay|lab, 300 s × 160 W|Pass `sample` = recovery measurement ID. The exact serialized core must be in the measuring hold throughout the non-destructive assay. Ice and ore fractions are kg/kg.|

Measurements are buffered onboard before downlink. In a blackout a scheduled exposure can finish without changing the ground chart. The recorder has eight slots, replacing the oldest acknowledged record first. It refuses another exposure if all are unacknowledged. `relay_survey {asset,id}` sends the stored packet again; a duplicate doesn't revise the first receipt or improve precision. Ground observatories report locally. `survey_records` pages in receipt order; filter by `asset`, `body`, `method` or `id`. Inspect `startedAt`, `epochs`, `observedAt`, `receivedAt` (T+ seconds), `validUntil`, `calibration`, `quality`, `footprint`, and the raw channel counts and quantum. Error is a nominal absolute half-width, not a guarantee for worn or biased hardware. A shared `correlation` means shared instrument/area/epoch calibration. Overlapping footprints are not independent replicates. Recalibrate and preserve contrary evidence rather than averaging it away.

Use `compare_surveys {body,evidence:[...],alternatives:[{lat,lon},...],altitudes:[...]}` for measured coverage, contradictory intervals, and two-body circular speed estimates (m/s, altitudes m). These are evidence-only calculations, not drag, insertion or landing checks. Cite measurement IDs in `estimate_body {body,quantity,value,error,unit,evidence,reason}` or `choose_site {body,alternatives,index,evidence,reason}`. Site index starts at zero; cite distinct delivered map footprints for all alternatives. A claim is authored, not a measurement. Retrieve prior claims or decisions via `survey_records` section `hypotheses` or `choices`. Use the public receipt `seq` in team notes and plans. An unmeasured landing remains possible with `fly_course` and coordinates instead of `choice`; no site promise changes physical conditions.

### The Unknown Moon — participant contract

60 days. The agency pays 35,000 credits for a commissioned observer already in Lune orbit; communications close from T+120 to T+600. Before descending, submit a tracking-backed `mu` estimate in `m³/s²` within 5%, choose a site from delivered maps, and use the assisted or supervised physical descent. Land the operating probe within 150 m, recover at least 1 kg water ice in one 2 kg local core, and receive both recovery and matching assay evidence by the deadline. All gates plus survival and solvency are mandatory. The assay is local; return the evidence by radio, not the physical probe.

### Draw, release and service a vehicle

`check_drawing` compiles a proposed drawing without reserving stock. `release_drawing` accepts the same arguments and appends a **complete** revision. Record `drawingRevision` (not the campaign revision) and pass it to `quote_vehicle` and `fabricate_vehicle`. `drawing_catalog` lists releases; `inspect_drawing` takes `drawing`, optional `drawingRevision`, and `section` = `draft`, `parts` or `lines`. A quote, a release and a manufacturing order are distinct. Revising a design does not change earlier orders, inventories or commissioned vehicles.

Example adapter redesign, as tool arguments:

1. `release_drawing {"drawing":"tug","modules":["lab"]}`. This uses one core tank and a Wisp, legs and shield. It is an engineering demonstration, not a recommended flight manifest.
2. `check_drawing {"drawing":"tug","modules":["lab"],"mounts":[{"part":"module:0","plug":"micro","at":[3,0,0]}]}`. The hub has a `spine` socket; the micro plug cannot mate directly.
3. Check and then release `{"drawing":"tug","modules":["lab"],"mounts":[{"part":"module:0","parent":"adapter:0","plug":"micro","at":[3,0,0]}],"adapters":[{"parent":"hub","plug":"spine","socket":"micro","at":[2,0,0],"axialN":90000}]}`. Compare both `quote_vehicle` calls by revision: an extra 80 kg and a higher price; the adapter has a 90 kN rating. No hull has been manufactured. Query the earlier revision to confirm the original mount is still present.

`stages` are in firing order, for example `[{"tank":"heavy","tanks":1,"engine":"torrent","engines":1},{"tank":"core","tanks":1,"engine":"wisp","engines":1}]`. Each nonfinal stage has its own recovery hub and legs (1,430 kg) and a ground-service umbilical, not a free orbital docking adapter. `ignitions` adds that many starts and kg per stage. For extra seats add `cabin` entries (four seats each plus two hub seats); for endurance add `battery` entries (1,200 Wh each plus the 300 Wh base). Omitting `modules` fits port, RCS, wheel, radiator, battery and relay. Supplying a list replaces that set. `coupler` may be `universal`, `probe` or `drogue`. `payloadKg` limits common cargo and does not add empty mass. `oxygenKg` and `waterKg` increase dedicated tank capacities over crew provision (4 kg oxygen and 14 kg water per seat), with 3 kg/kg and 0.2 kg/kg rounded up for tankage. The yard loads actual inventories separately.

`mounts` override `engine:stage:index`, `tank:stage:index`, `module:index`, `adapter:index` and recovery `hub:stage`, zero-based. Geometry uses parallel cylinders in metres, absolute body coordinates, +Z nose. Structural interfaces (`spine`, `payload`, `micro`) form one load tree rooted at `hub`; each `stageN` exits together, `core` remains. Only supplementary services may loop. `axialN` and `bendingNm` set force and bending ratings. Descendant resultants, spin and thrust load each parent. Landing loads use a 0.2 s arrest interval. Overload, overheating or fatigue can disable a branch without making its mass disappear. This is a rigid load-path approximation, not a flexible-body solver. A sprung split retains each bank and its contents; the two centres move apart at 1 m/s relative to their inherited spin. The release report includes spring energy in J.

`vehicle_engineering {"asset":"tug1","section":"parts"}` shows delivered, time-stamped geometry, load ratios, temperature (K), force (N), moment (N m), tank kg, serials, joint states, centre of mass and inertia (kg m²; products yz, zx, xy). Use `section:"lines"` for service connections. Service commands are delivered like other vehicle orders; a request does not prove operation. Ground components have their own local observations. Watch for stale samples.

- A moving `wing`, `radiator`, `relay`, `lab` or `drill` mount can specify `joint:{"travel":[2,0,0],"seconds":10,"watts":60}`. Send `move_joint {"asset":"tug1","part":"module:0","position":1}`. One translating end effector moves at a time, swept against the hull and other cylinders. Only 0 and 1 latch; an interrupted or intermediate pose has 20% mount strength. Recommand after restoring power or clearing an obstruction. Extension affects inertia, area, solar collection for wing arrays and radiator effectiveness. A stalled motor does not finish moving during a blackout.
- The standard harness connects power and data from the command hub, coolant to radiators and all tanks to the engines in their own bank. `lines` adds named directed paths. To specify the entire network of a given service, list that service in `replace`, e.g. `"replace":["fuel"]`. Lines have `id`, `service`, `from`, `to`, `rate`, optional `unit`, fractional `loss`, and `open` (true means connected). Use W for `power`/`coolant`, kg/s for `fuel`, frames/s for `data`. DC losses consume upstream Wh; hydraulic losses reduce available rate, not inventory. Shortest residual routes share each edge in drawing order. Ratings are capacities, not extra stores. A closed path cannot feed from an unrelated tank. The master valve and normal settling, temperature and ignition rules still apply after reconnection.
- `operate_circuit {"asset":"tug1","line":"feedA","open":false}` isolates a line. A failed load trips its incoming power breakers; repair the hardware before reopening with `reset:true`. Losing one path does not erase stored heat or wheel momentum. Use `pump_propellant {"asset":"tug1","inlet":"tank:1:0","outlet":"tank:0:0","kg":50}` for powered crossfeed. Include e.g. `{"id":"cross","service":"fuel","from":"tank:1:0","to":"tank:0:0","rate":5}` in the drawing. The pump draws 100 W, at most 100 kg/s and is bounded by the path, remaining source and free destination space; set kg to zero to stop. Pumping redistributes actual tank contents, not a second reserve. Close cross-ties to prevent unintended feed. Keep the external service line and drive idle while transferring.

### Fabrication and recovery

Release a design with `release_drawing {drawing:"Scout"}`. Use the returned **drawingRevision** in `quote_vehicle {drawing:"Scout",drawingRevision:1}` and `fabricate_vehicle {yard:"home",drawing:"Scout",drawingRevision:1,ships:["Swift"]}`. The separate `revision` in a write is the current campaign revision. A quote commits nothing. Fabrication stages and pays for the entire list once, in the stated order. The drawing is pinned even when a new revision is released.

For an orbital build, the commissioned hull and yard need compatible, exposed, powered and data-linked ports. An incompatible drawing is refused before staging. If another craft takes the last compatible berth during fabrication, the completed unit waits in its cradle. Use `orbital_berth` with `action:"radar"` to verify the latch, then `action:"separate"` with both endpoints idle to depart.

**Worked orbital run.** Suppose Platform is an operating workshop in 20 km Haven orbit with an assembler, free port, warehouse, pump, powered robot or qualified engineer, pressure, cooling and at least 1.88 kW of spare dispatchable power. Its stores include all the materials below except the two equipment kits, which are still on Freight. Even with a hard latch those kits are unavailable. `transfer_resources {asset:"Freight",to:"Platform",resource:"equipment",amount:2}` moves two 25 kg items, taking at least 50 s and 5 Wh at source. Wait for physical receipt; an order acknowledgement is not delivery.

Order `fabricate_vehicle {yard:"Platform",drawing:"Scout",drawingRevision:1,ships:["Orbiter","Sister"]}`. Inspect `query_yard {asset:"Platform"}` and page `query_history {asset:"Platform",tag:"yard_staged"}`. Follow the job id through these tags. On a remote link compare **measurement** epochs; the ground can receive several reports together or out of order.

* `yard_order` charges 15,720 once. Each `yard_staged` identifies one set of serials and one source kit. Unit bill: 1,540 kg metal + 1,239 kg structural + one equipment kit + one 5 kg parts unit + two 1 kg electronics = 2,811 kg. Add 6,000 kg fuel, 28 water, 8 oxygen and 25 RCS. The two holds therefore total 17,744 kg.
* At full rate Orbiter takes 5,856 powered seconds, including charging and the loaded test. `yard_test` should report a pass, one ignition’s 1 kg fuel, 8,815 kg on the latch and about 3,042.95 Wh cumulative work. There are 56 kg of trim. A pass releases **that hull**, not the sister. An unsuccessful firing leaves an unaccepted hull; diagnose the reported reason before retest.
* Suppose the bus drops 123 s into Sister and comes back 120 s later. Compare `yard_progress` when blocked and on return to rate 1: **5,733 s remaining** at both epochs with unchanged `spentWh`. The actual delay includes any restart and staffing delay. No input, charge or serial is reissued. To suspend intentionally use `control_yard {yard:"Platform",job:<id>,action:"pause"}`, then `resume` on the same job.
* If you `cancel` after work resumes, `yard_rejected` records 2,811 kg of scrap, not a fresh equipment kit, and returns 6,061 kg of liquids and gases. `yard_closed` gives the final spend; at nominal power the worked seconds are `spentWh × 3600 / 1870.6644`, excluding the outage. Reconcile **17,744 = 8,815 + 1 + 56 + 2,811 + 6,061 kg**. The first hull is intact; there is no refund. If a yard is destroyed, check the loss flag rather than counting recoveries.

**Refit.** Evacuate both craft, secure them directly to a working yard and finish transfers. `exchange_hardware {yard:"home",ship:"Swift",donor:"Drake",kind:"engine"}` exchanges matching active engine banks in 3,600 powered seconds. `kind:"tank"` exchanges compatible single-stage banks with their uncommitted contents. These are exchanges, not copies: the donor receives the removed bank. Serial, wear, fatigue and installed technology follow the hardware. Isolation closes the feeds and a completed refit invalidates acceptance. Compare both passports and `query_maintenance`; run `test_vehicle {yard:"home",ship:"Swift"}` (900 powered seconds) before using the new configuration. A workshop pass does not replace launch clearance or flight qualification.

`salvage_vehicle {yard:"home",ship:"Drake"}` drains an evacuated, unencumbered, attached hull, or recovers accessible surface wreckage within 20 m. Allow space for the whole vehicle. `yard_salvaged` distinguishes stock from hardware recovery (85% scrap on a retained hull, 35% on a wreck; balance waste). Scrapped serials and retired vessel identities cannot be used again. Separated stages remain independent assets with residual stores; neither separation nor a crash is a salvage receipt.

### Fly a finite course

`fly_course` is a supervised, one-shot onboard controller. It needs an accepted, powered, free engineered ship (a pad release may remove the site link), avionics, a usable feed and electronics, fresh inertial and navigation fixes, and authority for the full interval. Home launches require `range_order` booking, loading and arm. Scored vehicles get at most eight supervised dispatches per hull; rate service uses separately qualified routes. Orders to remote ships use the normal queue and expire under the issuing lease. The controller samples on board even without ground contact. It is not a guarantee of an orbit, synchronized docking or safe arrival.

- `fly_course {asset:"Beacon",mode:"orbit",altitude:10000,separateAt:40}`. Altitude metres above the reference sphere. First use `release_drawing {drawing:"Carrier",ignitions:24,stages:[{engine:"wisp",engines:1,tank:"pod",tanks:1},{engine:"wisp",engines:1,tank:"core",tanks:1}]}`, `fabricate_vehicle {yard:"home",drawing:"Carrier",revision:1,ships:["Beacon"]}`, await acceptance, then `range_order {ship:"Beacon",action:"book",load:{module:1}}`, wait for `readyAt` and the clear interval from `range_board`, `range_order {ship:"Beacon",action:"arm"}`. Separate at a sampled 40 m/s integrated engine expenditure, or omit `separateAt` for depletion staging. Hardware, residuals and recoil go with the released stage. The injection loop compares radius and velocity to prograde circular speed; the range verifies a subsequent independent revolution separately. Use another orbit interval for a correction. `throttle` limits the command fraction (0–1, positive); `reserveKg` protects an extra amount of otherwise free chemical fuel. A weak stage can fail before reaching its target.
- `fly_course {asset:"Scout",mode:"land",body:"lune",lat:0,lon:-165}`. Use a released Wisp/core with batteries, legs, radio, radiator, wheel, RCS and adequate propellant. Replace coordinates (degrees, east positive) with `choice` from `choose_site` to bind a surveyed target. Optional `mu` sets the estimated target gravitational parameter in m³/s². Navigation defaults are Haven 1e9, Lune 1.2e6 (nominal, **not** a measurement). Other destinations require an estimate. Automatic transfers span one parent–satellite edge; an obstructed departure first flies around the limb, then uses optical closing guidance, brakes across the sphere transition and follows a great circle above rotating terrain. These are short-range profiles, not a long-range interplanetary optimizer. For the return, obtain the surface report, `inspect_vehicle {asset:"Scout",ship:"Scout"}` if unlinked away from home, await its 600 s check and receipt, then `fly_course {asset:"Scout",mode:"land",body:"haven",lat:0,lon:0}`. At home, check the received position before `recover_vehicle {asset:"home",ship:"Scout"}`. Allow 14,400 s per interbody course plus radio delay. Inspect any recovered hull again before relaunch. A short local hop example: Lune 0°, −130° to `fly_course {asset:"Courier",mode:"land",body:"lune",lat:0,lon:-120.45}` with Needle/slim, at least 300 kg fuel and 300 s before the next operation.
- `alternate:{lat:0,lon:-165},maxSlope:8` authorizes one diversion when a new local radar observation exceeds 8° (scaled by a commissioned landing improvement). No alternate is checked from the pad. The loop only lowers the clearance target after range and lateral speed close. An interruption, unpowered radar or impossible descent leaves the actual trajectory; there is no position or velocity correction at the target. Terrain contact in the integrator rates the relative speed. Successful course evidence requires safe contact on the selected body inside the 10 m ellipse (12.5 m with a matching upgrade).
- `fly_course {asset:"Chaser",mode:"approach",target:"Peer",port:0,peerPort:0}`. Start in free flight within line-of-sight radar (100 km), close rates and ensure both ports are available and compatible. Port indices are optional. This uses the normal 250 m acquisition, wheel pointing, port corridor, grapple and ≥3 s soft capture checks before attempting hard latch. No custody exchange is included. A failed capture needs operator reassessment; use `orbital_berth` for a manual abort or separation.
- `fly_course {asset:"Tug",mode:"electric",watts:700,seconds:900}`. Load `electric` inventory; keep payload and wheel buses live. The controller requests prograde (or `retrograde:true`) pointing, waits for alignment within roughly 5.7°, and sheds ion thrust below 0.5 Wh. An actual bus trip requires a successful reboot, ≥5 Wh and reacquisition before restart. The ion engine is limited to 1,000 W, 30 km/s exhaust, 64% kinetic efficiency. The duration includes acquisition and outages, not a promised delivered impulse.

`seconds` is the interval limit (1–86,400 s; default 14,400 except electric, where it is required). To interrupt, send `flight_command {asset:"Scout",action:{op:"cut"}}` or `safe`; allow time for delivery. Fuel already expended stays spent. Chemical ignition spends charge and a start; a coast that loses settling needs a working RCS diaphragm feed, two seconds and gas equivalent to 0.1 m/s at 240 s Isp. Guidance uses a deep-throttle, balanced vector manifold with a 30°/s pointing rate and a small continuous pilot flame during slews. It does not rotate the chassis; actual mount torque, wheel momentum, feed, temperature, load, drag and power still apply. Typical sample intervals are 0.25 s terminal, 0.5 s for hops and insertion, 1 s for approach and 4 s in cruise (electric up to 5 s). The dynamics integrator substeps chemical flight at ≤0.1 s. The dedicated local guidance solution rounds BCI positions to 0.02 m and velocities to 0.0005 m/s (0.016 m and 0.0004 m/s for landing guidance with a matching installed improvement). A new setting earns feedback credit only after a later physical interval delivers thrust and changes the prior effective output. `query_courses {asset:"Scout"}` lists received outcomes; `query_courses {id:"course_Scout_1"}` includes sampled fixes, requested controls and measured effects. A trace is bounded to 32 records, not a continuous log. The course receipt pays for the trace on the downlink; missing receipts do not establish success.

### Range, orbital exchange and starter installations

`range_board {}` reports the one equatorial home pad, occupancy, fees, the present particle-weather bulletin, and the portable installation bill. These are airless launches: the 4 h bulletin is about range safety, not a made-up crosswind. Its exclusion lasts 600 + 60 × flux index seconds from the start of the interval; `opens` is inclusive and `closes` exclusive. The stand needs a working port, radio, workshop and an available rated engineer **not** traveling with the mission. Keep `home` supplied and staffed.

1. Use `release_drawing`, `quote_vehicle`, `fabricate_vehicle` and wait for actual yard acceptance. Check measured stock: yard test firings burn propellant. A certified payload capacity is not cargo.
2. `range_order {ship:"Beacon", action:"book", load:{module:1}, crew:[]}` costs 500 credits and loads to minimum onboard quantities, not additional quantities. Bulk amounts are kg to whole mg; equipment and modules are whole serialized items. The handling rate is nominally 1 kg/s through real lines, concurrent with at least 600 s stand preparation. Accessible stock, pressure, power, floors, other reservations and wear still apply. Use `range_board` to check readiness and wait out a hold. `scrub` interrupts work but does not give back elapsed time, reassigned inventory, charges or the pad. `clear` pays 250 credits to release the stand. Offload passengers separately if already boarded.
3. `range_order {ship:"Beacon",action:"arm"}` boards the manifest and costs 1,200 credits. Wait for confirmation, then authorize `fly_course` before the bulletin closes. Clearance expiry requires rearming; a paid launch attempt is not a trajectory guarantee. Follow `query_courses`, the flight telemetry and the delivered `safe_revolution` event. A complete orbit requires actual coasting through 360° around the departure body with lower apsis above all relief and atmosphere and upper apsis below the sphere of influence. Thrust or latching breaks the arc. The Empty Launchpad requires 100 kg of original serialized modules, equipment, electronics, filters, pumps, parts, seals or sample cases through that orbit. `lift_board` quotes commercial custody, deadlines and recourse. `lift_book {asset:"Beacon"}` reserves the provider instead: a measured equatorial Haven parking orbit, not rendezvous, customer acceptance, independent ascent or reuse.

**Docking.** `orbital_berth {asset,peer,action}` uses local sensor and latch hardware; remote outcomes must downlink. Read `radar` and maneuver in the same frame. Select `approach` within 250 m with optional zero-based `port`, `peerPort`. Exposed universal rings or complementary probe/drogue rings are required. Cut both drives. At `capture` the two face normals must be within 5°, key roll within 8° (modulo 60°), relative spin ≤1°/s, gap 0–0.4 m, lateral ≤0.12 m inside both forward cones, closing 0–0.2 m/s and transverse speed ≤0.05 m/s. Wait at least 3 s for the compliant ring. `latch` requires tip error ≤0.025 m, relative tip speed ≤0.035 m/s, attitude and key errors ≤0.5° and spin ≤0.25°/s. `abort` cancels approach or springs off the grapple; a soft capture times out at 120 s. Only after latch may you use `transfer_resources` or `move_people`. Stop the lines before `separate`; separation imparts recoil, not matching velocity. A hard-linked orbital assembly is not a surface recovery berth.

**First site.** A `choose_site` decision backed by prior measurements must cover the physical touchdown (within 0.5°). Land clear of other installations by 100 m. To `deploy_facility {asset,site,unload,crew?}`, bring **in addition** to `unload` a 1,920 kg kit (`module:18`, `equipment:4`, `parts:4`), 1 kg spare uranium for startup and over 120 Wh free charge. Leave a live port, power, radio, payload, life bus and feed. The site requires at least 0.01 kg uranium in `unload`; the 8 kW reactor consumes 0.01 kg/day. Site capacity 100 t. Allow about a second per kg including the kit, 3,600 s anchoring and 900 s powered acceptance, plus radio delay. Installation costs 1,600 credits. The starter provides housing for four, a radio, tracking, lab, reactor, battery, radiator, pump, port, storage, two robots, drill, refinery, workshop and assembler. Do not issue site orders before telemetry. A disconnected, damaged or unpowered pile of stock conveys no installation. Crew need delivered oxygen (at least 1 kg/person), water, food and free duty; leave oxygen reserve in the lander even when disembarking. If hatch transfer is held, clear the cause and use `move_people` after acceptance.

**Shore power.** A working port on a parked, directly connected ship can use a site’s surplus generation. After site and industrial loads, the converter reserves 400 W unoccupied or 800 W occupied plus cooling for 10% conversion loss. Fleet telemetry `launch.shoreW` gives ship-side power (360 or 720 W, zero when disconnected or insufficient). Excess current at a full pack is shunted. There is no drain on habitat storage to keep a ship online. Do not rely on this while coasting, sitting near but not connected to a facility, or running the site at its limit.

**Recovery.** For a retained vehicle at rest use `recover_vehicle {asset:site,ship}` within 20 m, then `inspect_vehicle {asset:site,ship}` (600 s, 100 credits). A vehicle beyond a local off-world pad can use its own computer for inspection, not repair. A failed survey requires a powered connected workshop; `repair:true` costs 1,200 credits, 7,800 s and two parts plus one per failed component. A mount repair preserves serial lifetime and does not restore worn-out devices, spent starts or tripped breakers. Reset affected electrical circuits with `operate_circuit` and use `test_vehicle` for loaded retest of a repaired registered frame. Component inspections, overhauls, refueling, authorization and clearance remain separate. Dismantle via `salvage_vehicle`: residuals, retained stock and scrapped hardware are not a cash refund. Reuse is proved only by the same physical serial flying again.

### Staffing and occupied sites

Use `query_workforce` with `asset`, `offset` and `limit`. Compare `measuredAt`, `receivedAt` and `age` with the decision clock. The site totals cover **all** residents, not only this page. The report is a measurement, not a reservation or a forecast. Check `query_orders` for an unconfirmed transfer or change of shift. `query_assets` shows the manifest, links, grid dispatch and power meter. A delayed departure report and an older arrival report are not two different people.

* `recruit_people` takes `asset: "home"`, a list of unique names in `crew`, and one `skill`: `pilot`, `engineer`, `scientist`, `medical`, `industrial` or `resident` (no initial specialist rating). The original operators are cross-trained. Hiring costs 100 credits per person and occupies home berths immediately. A booked passenger still at home cannot operate the destination.
* `move_people` takes `asset`, `to`, `crew` and optionally `relief` coming the other way in the same exchange. Check working, directly linked, pressure-safe ports, idle transfer lines, and powered, stocked receiving quarters. A failing source can use its manual hatch while pressure is safe. Four facility berths per habitat; ship berths depend on functioning cabins. Each passenger adds 85 kg to that manifest. A resident is counted, fed and exposed only where actually aboard, including in transit. Relieve ongoing assignments before boarding; continuous watches can rotate locally.
* `staff_shift` assigns `person`, `skill` and `hours` on an asset; use `when.at` for a future local start, not a promise of future availability. `set_watchbill` with `enabled: true` keeps one named human on duty for the selected skill, automatically drawing relief from fit people **there**. Disable it to release the position. Factory batches, engineering service, fabrication, range operations, contracts and research reserve real shifts. An equipped powered robot may run industrial or maintenance work, not a named watch, clinical duty or instruction. A job still needs its own machine, available power and cooling. Stop work at the originating service; a stalled machine can still occupy a berth.
* `train_worker` commits a qualified instructor and a learner for eight attended hours per rating. `end_shift` stops a manual shift, class or treatment by `job`. Restart classes with the same learner and skill to use prior credit. No partial credentials. `treat_worker` commits a local `medic` and `patient`; two days of supported recovery from incapacitation take 16 hours with uninterrupted care. Relief clinicians may be needed. Recovery, dose and injury history follow the person.
* Each hour on shift adds one fatigue hour. Each off-duty hour removes half an hour of fatigue. The standard ceiling is 8; `employment` with `action: "overtime"` raises it to 12, `standard` restores 8. At the limit, rest to zero. Subtract two hours for morale below 70 and two for accumulated dose at or above 250,000 µSv. Dosimetry uses the local equipment monitor's increments (8 µSv/h plus event exposure). Below 25 morale, injured, resigned, unsupported, suspended, assigned or in mandatory rest: zero free hours. Otherwise subtract fatigue from the ceiling. Sum once per name, not once per credential.
* Each started registered employee-day costs 10 credits, settled at 86,400-second boundaries. A paid day raises morale by 2 up to 100, missed pay costs 25, settlement of arrears restores 10 for employed workers, and three misses trigger resignation. `employment` can accept `resign`, offer `retain` for 50 credits (+25 morale, clear arrears first), or `discharge` a returned former employee at home for 20 credits. Remote changes affect the salary register on receipt, not by reading hidden status. Resignation alone never removes a consumer; plan and fund real return passage.

For example, on an otherwise idle solo sandbox, post one engineering watch at home. At the first six-hour report the assigned operator has six fatigue hours but zero **free** hours; the seven other rested operators supply 56 hours. `finance_report` shows cash, pledged funds, next payroll (80 credits) and next upkeep (2 for one registered asset). With no arrears or other transactions, free cash after that day is opening cash less pledges, 80 and 2. Compare the actual payroll posting in `query_ledger`; arrears block discretionary spending.

### Provisioning and The Winter Colony

The supported recycling baseline per person per day is 1 kg food, 0.24 kg water and 0.19 kg net oxygen. Without recovery, plan on 3 kg water and 0.84 kg oxygen. The validated habitation upgrade reduces recycled water demand by 20%. Leave an oxygen pressure buffer: per occupied 3 m³ berth, at least `14000 × 0.032 × 3 / (8.314 × cabin K)` kg, in addition to net consumption. CO₂ must remain below 2 kPa; safe cabin temperature is 255–322 K. Actual support has priority over promises. Severe exposure incapacitates at 120 stress seconds and kills at 600; dehydration adds one stress second per 144 seconds and an entire day without food is fatal. A restored service or replacement crew does not erase the affected people or the earlier interval.

Check `facility.dispatch` (W) against charge and capacity (Wh). Occupied facilities draw 120 + 100 per resident, plus 80 for heating in darkness; avionics add 15, radio 35. The array controller holds stellar flux and orientation samples on absolute 900-second boundaries. Incidence, shadow, atmosphere, dust, stellar variation and equipment condition affect output. Charging is 95% efficient, discharge is 90% efficient. `configure_feeder` sets W and cooling limits across a direct physical link; it does not transfer inventory. A connected backup burning 0.01 kg uranium/day must have fuel and working equipment.

At Haven North track at least two residents continuously for 180 days, including a measured unbroken polar night of at least 60 days. Protect essential services throughout and finish with operating heat and power and 30 days of **free** local provisions at actual occupancy, minimum two. A spring recharge does not repair an earlier interruption.

### Credits, risk and trade

Performance grants count customer acceptances received after the start and **through** the review time. A downlink arriving at review counts; a measurement made before review but arriving later does not.

`finance_report` reports integer credits and present liquidity. The agency opens with 2,000,000. Cash minus active escrow is spendable unless an invoice is delinquent, when new spending stops. `query_ledger` pages postings, escrow changes, arrears and insurance. Reconstruct a period from its opening balance, subtract cash outflows, add receipts, then subtract the running sum of signed escrow changes. At day one with eight employees and one registered home asset, 80 wages + 2 registry upkeep leaves 1,999,918 absent other business; a 6,000 hold makes 1,993,918 free. A priced remote command locks the authorized maximum at transmission request. Execution spends only that envelope; a received terminal disposition posts the charge or releases it. Silence is not a refund. Unsent cancellation releases immediately.

Each day-end pays 10 per employee for the started day and 2 per registered asset until reported retirement. Missed payments remain due, oldest first; a late receipt may restore wages, not historical solvency. `draw_credit` permits one loan, subject to mandate: principal and prospective interest must fit 100,000 + 5,000 per standing point (positive benefit capped at 10 points), less debt, pledges and arrears. Interest is 0.1% of principal rounded up at each day-end; repay early with `repay_credit`. Interval statements use (from, until], expenses by accrual and service earnings on acceptance. Neither title trading, home transfers, principal, insurance nor subsidies count as external service income. A qualified charter exchange pays 2,000/kg up to 100 kg/day from the finite settlement administration after actual first-use consumption and delivery of the signed receipt.

`insure_carrier` covers a reported empty hull directly berthed at Haven home before dispatch. Stated limit 1,000–20,000 for 1–90 days; premium rounded up at 5% + 0.1% per day + 1% per negative standing point. Deductible 20% rounded up. Only uncrewed total loss in (start, end], witnessed by the powered Haven station above its horizon or by the 20 m pad camera, qualifies. No payment for unseen losses, injury, cargo, partial damage or retirement. `claim_loss` redeems each witnessed event once from underwriting collateral, never a replacement craft.

`market_quotes` gives the latest delivered warehouse tape, currency, units, reference, bounds, capacity and validity. Register another warehouse with `open_market`. Bids pledge credits at (limit + 1) × quantity; remote bids require `market_wallet` first. Asks reserve free physical stock. `market_order` uses whole kg or whole pieces; choose exclusive expiry after the next auction. One daily auction, 100 units across products, at most 128 live orders. Highest bids match lowest compatible asks, then earlier local placement and smaller rank; no self-cross. Pay ask plus 1 per unit. `market_cancel` cancels residuals or returns an unused wallet. Expiry releases remaining collateral; ground learns remote fills, cancellation and refunds by receipt. A `market_fills` trade changes local title, not physical location. Demand under separate carriage terms needs physical receipt.

The next price is round(base × [1 + (reference − unsold listed stock + unmet backed units)/(2 × reference)]), clamped between half base rounded up and three times base. Unlisted private stores are not free exchange float. Offices bid from their own last published tape every fifth round, not from pending orders. The settlement alternates filters and fuel; the institute consumes filters. A staffed Haven consortium can process one new filter per shift from 3 kg ore and 150 Wh, retaining 1 kg tailings. Lost power stops warehouse trading. No off-world opening endowment or automatic delivery.

`contract_board` publishes one backed capacity slot per type. `request_tender` can seek a free slot at a reported warehouse. `contract_decision` accepts against a performance bond, declines, defers subscription once by two days, defaults or proposes an amendment. A proposal alone changes nothing. After a day, a customer with nonnegative agency standing can accept up to three more days for 90% of the original price if still before deadline. Cite the current version on `present_contract`. Fuel requires consumption; industrial work requires a new completed filter job and a usable unit; transport requires a distinct completed inbound line carrying ≥10 fresh kg. Employment, radio service and laboratory research require a qualified hour; research also uses 1 kg ore and 150 Wh. The signed result must reach the buyer by the inclusive deadline. Success adds one standing point, breach costs the bond and two points. New quotes vary 2% per standing point up to ±20%. `request_funding` can reserve 2–6 thirty-day installments (1–1,000 each); renewal needs at least one accepted contract, no defaults and nonnegative standing every period. `funding_history` shows withdrawal. Other liabilities survive.

`freight_board` / `order_freight`: one staffed Haven road carrier, up to 100 kg, three days, finite depot, 20% deposit rounded up; remainder on working home warehouse receipt. No off-world last mile. `lift_board` / `lift_book`: one provider slot also sought by the freight operator. Idle uncrewed port-equipped home payload ≤60,000 kg, 500 booking + 6,000 on insertion, two days in provider custody. Cancellation (`lift_cancel`) or failure forfeits only booking; surviving payload returns to the home berth. Measured orbit 25,000 ±50 m, prograde equatorial over home. Commercial insertion never proves independent launch, rendezvous, recovery or reuse.

### The False Economy

Use `lifecycle_report` to compare actual accepted demand, throughput, margin, downtime, expenses and liabilities. Every 15 days through day 180 supply one certified 2 kg filter (standard) or eight (high); full lifecycle ceilings 18,700 / 27,000 credits respectively. Pay 200 per imported certified unit or compare a local license: `commission_line` uses one equipment kit, 100 Wh, two engineer-days, 6,000 capital plus 500 secured retirement. `run_line` processes 1–8 units per staffed hour, consuming 3 kg metal, 30 Wh and 15 credits each and retaining 1 kg scrap. Service costs 100 every 30 days, cleaning 150 and a day offline after four batches. `retire_line` releases the kit as scrap; an idle commissioned line closes automatically at the final settlement. Only backed production certificates qualify, not untested spares or scheduled shipments. Each accepted filter earns 220; penalties 500 per missing unit. No income offsets the cost ceiling.

### Supply service and safe withdrawal — participant guide

`query_supply {}` reads the franchise and the first page of measured asset coverage. Filter with `asset` or use `offset` / `limit` for more assets. `from`, `bookAt`, `deadline`, `earliest`, `measuredAt`, `receivedAt` and `arrives` are absolute mission seconds; durations and ages are seconds, rates kg/day, days nominal days of stock, track positions m, speeds m/s, energy Wh, money whole credits. The coverage page uses received reports only. `age` is since measurement, `receiptAge` since delivery. Compare `rate` (reported consumption at this occupancy and recycling setting) to `observedNet` (change between reports; includes production and transfers). Neither predicts an outage. `free` excludes claims and protected floors; `accessible` also excludes inaccessible stores and the O₂ pressure reserve. Null days means zero measured demand, not an unlimited resource. Changes may be known to a local operator before the next report. Check `query_inventory` for claims, floor, storage and line progress, `query_workforce` for occupants and shifts, and `query_history` for support interruptions and receipts. A recovery does not cancel downtime, exposure or a missed delivery.

`duties` lists beneficiary, destination, window, accepted grade, amount, priority, version, current acceptance and dependencies. Times of physical receipt count, including the deadline itself. `automatic` means one standing booking attempt at `bookAt`; it is not guaranteed service. `corridors` gives permitted ground cars, published capacity, certified stock, permits, signed stop coordinates relative to source, ticket price and earliest nominal full-load completion if sent now. `available` concerns the vehicle and permit, **not** stock, power or funds. `availableCredits` is limited by both uncommitted treasury and the remaining service appropriation; compare future inspection and liability costs before spending. `journeys` distinguishes loading, rolling, held, unloading, returning and ready. A reservation, title, quote, planned shipment, stranded car or unsupported terminal counts as zero delivery. `query_assets {asset}` shows the measured `facility.jobs`, `facility.dispatch`, wear and occupancy; `facility_catalog {}` gives input, yield, heat, sustained W and surge W. Work IDs come from the queue, not the recipe names. Use `query_orders` to distinguish issued intent from local execution.

- `prioritize_work {asset,job,priority}` (0–100, higher first) changes arbitration, not prior consumption. `control_work_order {asset,job,action}` pauses, resumes or cancels; cancel scraps unfinished material. `create_work_order` accepts recipe, count, interval, priority and earliest `at`. `configure_facility` and `configure_feeder` manage equipment and connected buses. Reserve, transfer or release actual stores via `reserve_resources`, `transfer_resources`, `cancel_transfer`, `release_reservation`. Only the authorized emergency desk can override claims with `emergency_diversion {asset,to,resource,amount,reason}`. Verify the displaced claim, owner, grant, amount and residual duty. An override is neither a refund nor a waiver.
- `dispatch_relief {corridor,duty?,amount?}` pays one ticket and packs bulk stock now. Default is the first eligible open requirement up to capacity; explicit amount is positive whole kg. Compare destination, deadline, permits, commitments, power and room. `revise_delivery {duty,corridor,at,reason}` exercises agreed standing-slot replacement before the attempt; 20 credits plus eventual fare, no extension of the original delivery window. `reroute_freight {journey,to,reason}` diverts within paid range before unloading. The original duty remains. A blocked car retains the goods; remove the obstruction or use an authorized siding. See `freight_packed`, `freight_departed`, `freight_held`, `freight_receipt`, `missed_departure`, `contract_shortfall`, `production_dispatch`, `fleet_certified` and `maintenance_missed` in history.
- The evacuation desk must distinguish the original duty from protecting life. For a `crisis`, the complete opening franchise is `crisis.sources`. `earliest` **there** is a lower bound from the opening epoch at rated travel speed, deliberately ignoring handling and competition. Use the original appropriation and immutable stock/capacity/permit terms, not depleted stores or elapsed time. `justify_retreat {sources:[{id,evidence,upperKg}],reason}` requires a cited, conservative bound for every source, including any excluded one. `contract_site {asset,to,reason}` pays 120 plus agreed recourse, moves all present people through a working pressure hatch and reconciles displaced service. This is separate from filing the bound. Use `move_people` for ordinary relocation. `close_site {asset,reason}` costs 200 and requires no people, hazardous process loads, claims, unfinished work or remaining service obligations; it disconnects and retires the site, not its ownership. Safety holds use `suspend` and do not terminate occupancy. Review and spending limits still apply.

### Technology: prove it, build it, put it to work

`technology_records {section:"catalogue"}` lists the six test protocols, their controls, consumables, watts, seconds, ratings and prices. Other sections are `claims`, `processes` and `results` (receipt order; filter by `claim` or result `asset`, then `offset`/`limit`). `results` is not live laboratory state. Read `query_orders` for the disposition of an uplink and `technology_records` for the later experimental or shop result. Local observations and flight controls appear in `survey_records` and `query_courses` only after delivery.

1. Science registers `register_technology {claim:"loop",path:"habitation",construction:"reinforced",predictionPct:26,minimumPct:20}`. Positive percentages are relative improvements over the specified control, including **reductions** in loss and demand. `construction` is `reinforced` or `light`. Add `engine` only for propulsion; `body` only for entry, propellant or landing. Registration fixes the application, control, independent evidence, conditions, prediction and acceptance threshold. To change a target, register a new ID with `revises:"loop"`. A revision starts without qualifying experiments; it does not change a previous measurement or verdict.
2. Science runs `trial_technology {asset:"home",claim:"loop"}`. This example takes 172800 s. Advance through the end, inspect the result, then repeat with a fresh specimen. Each trial occupies the laboratory, instruments and power/cooling budget for the full run and a scientist for the first four hours or the whole run if shorter. One research or retrofit job at a time per facility. Electronics are consumed in FIFO order as serialized specimens. Charges and consumed materials survive a trip, loss of attendance or power cut. Interrupted work is finished, not paused.
3. A claim needs two independent, non-overlapping, **received** `supported` results. Use `accept_technology {claim:"loop"}` to release the process (same ID). This does not alter installed equipment. A positive measured gain can still fail. The paired readings report their units, instrument, specimen, trial and receipt epochs, diagnostics, gain and a nominal absolute error half-width in percentage points. Support requires the lower bound to reach both the stated threshold and the safe process rating. A failed physical acceptance check or upper bound below the threshold is `contradicted`; remaining overlaps are `inconclusive`. Uncertainty grows with poor calibration or derated instruments. A reread, repeated packet, reused core, correlated measurement or replay of one flight cannot supply replication. A late contradiction or field failure starts review on receipt and suspends a released process. The original evidence stays available; establish a revised claim with fresh trials to return to production.
4. Engineering runs `produce_technology {asset:"home",path:"habitation",process:"loop"}` at the intended installation workshop. Read the returned build result's `serial`. After manufacture, use `use_technology {asset:"home",serial:<serial>,operation:"commission"}`. At a remote site substitute its address for `home` in both steps and wait for each downlink. Both steps need an engineer, powered workshop and spare electrical/cooling capacity. A reinforced build consumes one parts unit and one electronics unit over 7200 s; rated commissioning takes 3600 s. A flight upgrade also needs `target` naming a compatible, directly latched, idle serialized hull. Repeat `test_vehicle` and renew affected route qualifications after refit. Inspection does not restore eligibility.

**Bootstrap and controls.** No process is a prerequisite for another. Start with ordinary home instruments and work orders, or fly an instrumented vehicle or the starter plant with its regular equipment. An uninhabited destination does not come with a scientist. For paths using external data, pass `observations:[...]` in the order below, using measurement IDs rather than event numbers. For a flight control, add `flight` from a successful post-registration `fly_course` landing with real feedback. Preflight maps and navigation must arrive before the flight. Use different control flights and fresh calibration groups for replication.

| Path | How to run the basic test | Certified installation |
|---|---|---|
| `habitation` | No extra citations. Keep a baseline powered, recycling habitat occupied and supplied for two days per run. Compare the actual water meter with the condensate collector in kg/person-day. | Powered facility recycling uses 20% less net water (0.192 rather than 0.24 kg/person-day). Empty or unpowered quarters cannot demonstrate savings. |
| `solar` | Install a standard solar module first if missing (`create_work_order` survey, then install). Use `observe_target` with `method:"radiation"` on this body. Compare equal-area reference and candidate output over 24 h in a dose chamber. Use fresh independent epochs. | 12% higher tracking grid array output in sunlight; actual additional Wh require demand or charging headroom. |
| `entry` | Send a lab-equipped shielded probe to a body with an atmosphere. Return an in-situ `profile` resolving nonzero density and a controlled atmospheric descent with measured heating. Use the powered lab and radiator to compare absorbed heat and coupon mass loss. | 15% less incident heat passes through a fitted shield in the tested atmosphere. |
| `propulsion` | Specify the engine family. A pump, radiator, equipment, electronics and 12 kg chemical feed support two scaled stands. Compare sustained vacuum thrust and three restarts. No assay credit. | 5% higher rated thrust and correspondingly higher full-flow demand on a compatible single remaining stage. Restricted feed can still cap thrust. Field credit comes from measured chemical propulsion, never auxiliary electric thrust or translation jets. |
| `propellant` | Survey, mine ice, separate it and make water at the source site. The local share of the mixed water line must reach 1%. Use `drill` or `sample` with `recover:true`, then `assay` with `sample` set to that core's observation ID. Cite the assay; both core and assay must have returned. Use another core for the second 5 kg versus 5 kg refinery test. | At the assayed site use `use_technology` with `operation:"refine"` and the commissioned serial. An accepted 80 kg batch yields 75.2 kg compatible chemical fuel instead of 72 kg. The rest is waste; original local and imported mass shares follow the lot. |
| `landing` | Fly controlled landings inside distinct `radar` footprints with current `tracking` arcs. Cite radar then tracking from the same body as the touchdown. Compare navigation tolerance using measured grade and touchdown residual. | 25% larger landing navigation and diversion envelope on the tested body only. Landing gear, forces, physical surface and vehicle clearance still govern touchdown. |

Use `suspend_technology {process:"loop",reason:"..."}` to stop production. Use `use_technology` with `operation:"inspect"` or `"service"` for a mounted serial. Service consumes one parts unit, takes an hour and resets the maintenance interval, not the loss history. The 2 kg light package has a 45-day inspection recommendation and a 60-day service life; reinforced is 6 kg, 1200/1500 days. To roll back, build the same `path` **without** `process`, then commission the new 10 kg mature unit (2400/3000 days). Removed units remain isolated and accounted for. An acceptance, purchase or stockpiled package alone is not an operating improvement.

**Operator interpretation.** Use the physical technology facts to trace claim → acquisition/flight controls → test and downlink → process → build → commissioning → measured effect or failure. Costs are whole credits, elapsed staff seconds, electrical Wh and the physical bill of materials. These are reduced-order paired instruments, not molecular material or combustion solvers. The calorimeter repeats weak pulses on the same two coupons to resolve mass loss (at most 72000 pulses, 75 kJ minimum accumulated per coupon); it still counts as one trial. Exposure uses a reference lamp and measured radiation, not a forecast of site sunlight. Paired-gauge error bounds are not statistical confidence intervals and are not shrunk by repeated reads. Retrofit lifetime is a fixed calendar wear limit separate from the host component's fatigue. Field effect records cite the actual installed serial; the hydration meter reports avoided consumption, not newly created water.

### Local controllers and reusable routes

`query_automation {asset?,controller?,route?,version?,offset?,limit?}` returns `items` ordered by delivered sequence. `measuredAt` is the onboard event, `receivedAt` is the ground receipt, and `data.input.at` is the actual observation, all T+ seconds. `{controller,version}` is local to one executor. For detailed terms start at the `installed` or `authorized` record; check `query_orders` for pending uploads and `query_assets` for the last local status. A missing downlink is not a failed operation. The local computer keeps its current clock, counters, last input, prepaid balance and one outstanding operation ID across resets. Each delivered version retains up to 64 records including first installation, qualification, refusal, stale input, reset and withdrawal. The normal limited radio queue still applies. Use `query_history` for corroborating transfers, inspections, workshop tests and safety interventions.

A service program is one typed guard and one fixed local output. Use `install_controller` on an active executor. Start at version 1; the next consecutive version replaces the same slot **on local receipt**. `at` (optional) is the first evaluation, `until` exclusive expiry; `interval` 30 s–30 days, `sampleEvery` 1 s–30 days. The guard samples only on evaluation, compares using inclusive `at_least` or `at_most`, and rejects unknown or older-than-`maxAge` readings. A still-valid cached sample can fire more than once. Use `maxAge:0` for current inventory. Sensor forms:

- `{channel:'free',resource}` uncommitted kg or whole items after reserves; `{channel:'condition',part}` operational output 0–1; `{channel:'charge'}` Wh.
- `{channel:'density',body}` latest locally buffered profile, kg/m³, with source, absolute error and original acquisition time. No ground receipt needed; reading it again does not renew the observation or its validity.

`action` is one of `{op:'transfer',to,resource,amount}`, `{op:'reserve',resource,amount,seconds}`, `{op:'inspect',target,part}`, `{op:'maintain',target,part,work}` (service/repair/replace/overhaul/retest) `{op:'scrub'}` or `{op:'isolate',reason}`. Install a transfer at its **source** for either loading or unloading. Both endpoints need a working, powered direct connection. `minimum` is additional free source stock to leave after each draw, not permission to override an existing floor or claim. Workshop duties still require qualified labor or an eligible robot, tools, supplies, time and acceptance. Isolation is an emergency hold, not an automatic release. Only the installing role's ordinary operations are eligible. All outside recipients must appear in `recipients` (up to eight) and fit the submitting grant. No computed target, external call, delegation, iteration within a cycle or fallback to a different output. Installation is reviewed as a whole. The signed mandate outlives a desk change, not its local expiry.

Elapsed work and prior commitments stand. At a boundary automatic isolation and `emergency:true` reserve orders precede the manual radio queue, then ordinary slots run in original installation order. A losing order records its refusal; a busy line cannot be spent twice. No new dispatch while a local receipt is outstanding. `reset` = `resume` at the next scheduled opportunity or `halt`; `failure` = `retry` on a later evaluation or `halt`. No catch-up burst. `disable_controller {asset,controller,version,reason}` disables future cycles, not already accepted physical work. Limits per executor: eight slots, ≤4,096 evaluations and ≤256 dispatch attempts per version. `budget` (0–256 credits) buys one nonrefundable voucher per attempted action at installation, with the normal remote spending hold until acknowledgment. A guard skip is free, an actuator refusal spends a voucher. `trials` (1–8) supervised successful operations must complete before subsequent local duties count as production. A new version starts without proof.

**Memory maintenance.** A ship can monitor `{channel:'correctable'}` with `at_least` 1 and dispatch `{op:'scrub'}` while powered in standby. The manual equivalent is `scrub_memory {asset}`. Allow 0.2 Wh per bit, only 1–3 errors and no existing parity trap. Choose an interval short enough to act between exposures and leave credits for subsequent cycles. A trap requires reset and recovery of the affected breakers; correction does not undo a trip.

**Restricted acceptance example** (sandbox with 1 free pump at home, logistics or solo desk; use the normal revision and request key). Submit `install_controller {asset:'home',controller:'spares',version:1,recipients:[],sensor:{channel:'free',resource:'pump'},comparison:'at_least',threshold:1,action:{op:'reserve',resource:'pump',amount:1,seconds:60},at:60,until:900,interval:120,sampleEvery:120,maxAge:0,minimum:0,reset:'resume',failure:'halt',cycles:4,dispatches:4,budget:4,trials:1}`. Advance to T+200. Inspect `query_automation {asset:'home',controller:'spares'}` for `completed` trial, `qualified`, then a distinct non-trial `completed`. Send `disable_controller {asset:'home',controller:'spares',version:1,reason:'Acceptance complete'}`. Confirm no later reservation, even though the second hold lives to its own expiry.

For reusable autonomous service, review `authorize_route` **before** `schedule_exchange`. Example: `{asset:'courier',from:'glacier',route:'quarry',policy:'shuttle1',until:31536001,trials:3,attempts:6,dispatches:256,minKg:10,maxKg:12,maxWind:0,maxError:1,minHealth:0.7,minReserve:10}`. `route` is the opposite pad, `from` the base of the reversible pair. At most 16 route slots per carrier. Require 2–10 distinct successful varied physical demonstrations within at most 20 trial starts; `dispatches` permits 1–1,024 later production starts. A physical landing **and** a distinct complete customer unloading must be locally accepted. Repeated receipt, preview or unchanged payload, crosswind and navigation uncertainty cannot provide another distinct trial. No controller can supply these measurements as arguments. Exact endpoints count: e.g. 2,000–8,000 kg, absolute crosswind ≤18 m/s, uncertainty ≤75 m, functional output ≥0.92 and remaining usable delta-v ≥450 m/s. Unknown critical values block dispatch. The current shuttle operates on airless routes; wind is zero there. Actuator cycles recheck the envelope; violation withdraws further authority and cuts commanded thrust, not the velocity already gained. Equipment degradation, changed serial/configuration, environment revision or changed terms require new proof, without invalidating an unrelated inventory rule. To renew while qualified and idle, submit identical terms changing only expiry or production allowance. `revoke_route {asset,route,policy,version,reason}` withdraws that version on receipt. Earlier approvals remain historical evidence, not dispatch authority.

**The Automation Accident** — 30 days. The inherited metal feed runs between two linked ground stores. Keep depot at or above 20 kg continuously. Use `query_automation`, physically contain the version, and file `report_automation_fault {asset,controller,version,condition,evidence:[seq1,seq2],reason}` citing two distinct delivered completion records demonstrating the implicated input. Use the same service slot for corrective proof; require a rejected stale inventory reading, no recurrence and two distinct 10 kg automated deliveries to works after qualification. Manual loads, intervention alone and trial loads do not count as renewed service. All normal protected-life and solvency gates apply.

### Scheduled two-pad service and The Hundredth Flight

The Hundredth Flight supplies a previously manufactured uncrewed `courier`, two powered Lune workshops (`glacier` supplies ice; `quarry` supplies ore), propellant, spares and customers, not a qualification. In 365 days deliver ≥5 kg of newly demanded material on each of 100 distinct **production** flights of that registered hull. Each flight must leave the surface under power, travel ≥1 km, land safely, connect within 20 m, complete unloading and acceptance, and turn around. Leave the same carrier able to depart again. Trials, repeated receipts, commercial lift, substituted hulls and already consumed stock do not count. The charter requires ≥10 kg per qualifying inter-node delivery; departure and acceptance must be within the same published interval. A receipt after turnover cannot backdate a flight. Automation continues under its own original limits during ground turnover or blackout.

1. At two reported airless surface pads provide working ports, power, workshops, pump, supervision or robotics, propellant and maintenance parts. Start at either one with a healthy registered uncrewed vehicle. Each customer workshop accepts one order per 21,600 s shift, dated on loading (elapsed mission time starting at zero). A sends fresh ice to B; B sends fresh ore to A. The customer consumes the goods on acceptance. Previously delivered stock and material not originating at the loading site are not fresh. Protect critical stock with reserve floors before scheduling. Production in the charter can earn external settlement fees only after confirmed acceptance.
2. Send `authorize_route` to the carrier with `from` = A, `route` = B, `policy` = `shuttle1`, a bounded trial allowance, production count, expiry and operating envelope. The grant covers both directions. `schedule_exchange` uses `asset` = carrier, `from` = A, `to` = B, `lotKg` = 5–10 (up to 7,998 in sandbox), `fuelKg` = target free propellant on boarding, `period` = 21,600–31,536,000 s, `legs` = 1–512 **including trials**, `until` = exclusive expiry in elapsed seconds, `finalService` = whether to turn around after the last load. The three-load cycle is `lotKg`, +1 kg, +2 kg. Include the full range in the approved envelope and allow for actual fuel use, including the in-flight delta-v floor. Three distinct demonstrated loads permit three varied trials; this policy does not create more variations. The airless route uses zero crosswind, a 0.35 m nominal position bound, measured rated component output and free active-stage vacuum reserve. The authorization and service are separate reviewed remote commands: check delivered receipts. A valid renewal with unchanged limits before the permit expires retains qualification. Never assume a message still in transit is in force.
3. Installation prepays 100 credits per leg plus the initial 100-credit check, nonrefundable. Each 600 s vehicle inspection requires a stationary linked ship and consumes 20 Wh at the workshop. The local controller books actual port inspections and preventive engine overhauls, including parts, staff and elapsed time, at duty limits. Cargo and fuel move on powered custody lines (nominally 1 kg/s). Once clear, the next order starts after the selected period measured from the previous launch; trial spacing is capped at 12 hours. Work may delay this. A refusal halts the service, not the world. `query_assets` carrier `cadence` telemetry shows the version id, remaining inspection credits, task, status and next scheduled instant. Inspect `query_courses`, `query_automation` and received `exchange_accepted`, `turnaround_complete` or `exchange_stopped` events. To end the mandate send `withdraw_exchange` with `asset` and `controller` = reported id. Only that installation is withdrawn on receipt; work in progress and physical flight are not undone. An unserved final hull still needs recovery clearance.

## Operator reference

**Private from here on.** Includes calibration answers. The operator can reconstruct physical state, unlike a flight desk. Do not feed these records into an independent trial.

### Reconnection, release and rollback

One database may hold classic flights, delayed Darkstar trials, Mission Operations, Endurance and Expedition. `FARPOINT_CAMPAIGN` names one opaque campaign ID, not a family. Unknown, ambiguous and incompatible assignments fail before discovery. Opening a pre-Expedition save does not convert it. Expedition pins `expedition/1` with revision 2 of rules, physics, evidence, protocol, economy and scoring; generator and baseline policy remain at revision 1. Use build `5ca1856` for the earlier all-revision-1 Expedition worlds and unfinished studies. A sealed study report is an immutable snapshot and can still be read; its constituent worlds need the matching build for replay. The planetary realization is fingerprinted independently. Do not repair a version error by changing the manifest: use the build that wrote the world.

**Participant.** Record the entire request before sending a write, including the current revision and a new key. After a lost reply, reconnect to the same assignment, actor, role and grant and retry that request unchanged. A committed refusal can spend an attempt too. Never reuse its key for a different beneficiary, time or amount. On a revision conflict, refresh the briefing; a retry is not a new decision. At `partial:true`, `advance_to_decision` has committed a paid slice (at most 30 days). Submit only its `continuation` with the returned revision and a **fresh** key. This costs no second attempt, even at zero remaining. A later decision invalidates the token. A shift ends the departing lease exclusively; the new occupant should check the journal, orders and receipts, not replay the founder's command or reuse their continuation. A sent order is not proof of execution. Receipt time is when the desk learned a result; `measuredAt` is the original observation epoch (elapsed seconds, 86,400 per day).

**Operator.** Use `node ops/expedition/director.ts replay ID` to replay from genesis or append a revision number to check a saved boundary and replay its suffix. Compare on the same Node 24 runtime, platform and pinned build. Replay includes accepted actions, chargeable refusals, private events, evaluator slices and costs; a divergence reports the first disagreeing revision and, for a regenerated event, its position in that revision. A mismatch sets a nonzero exit status. Starting at a later checkpoint is not proof of the earlier prefix. Keep traces, checkpoints, screening diagnostics and backup files private. Sealing an individual outcome does not release a study bank.

To suspend allocation, start operator processes with `FARPOINT_DISABLE_EXPEDITION=1`; this blocks new Expeditions, not historical creation, checkpoint access, live resumption or replay. Drain writers at committed boundaries. Back up the whole database with a SQLite-aware backup (or stop all connections cleanly before copying; never copy a live main file without its WAL). Retain the exact runtime, dependency lock and build beside the backup. Test restoration on a private copy by replaying a historical and an Expedition ID. Run the historical launcher only for its original assignments; keep Expedition data intact and use its matching build to resume. Remove the flag only when new allocations are intended.

The bundled `test/fixtures/7de6e865e3` manifest and compressed SQLite image were recorded from a clean archive of release `7de6e865e36b2ca65d6fd713a81c29014f074a32` on Node 24.24.0 Linux x64 with synthetic local commands, not pilot data. `node --test test/expedition-archive.test.ts test/expedition-store.test.ts` uses temporary ledgers to exercise reopening, mixed profiles, interrupted commits, retries, boundary replay and rollback.

### Reviewing a committed Expedition

From the project directory with the same database, run `node ops/expedition/observer.ts ID fleet 4191`. Replace `fleet` with the desk to reconstruct (`solo` in a solo run). For private physical review run `node ops/expedition/observer.ts ID operator 4192` separately. Open the exact URL printed by each process. The default port is 4191. Each listener is local to 127.0.0.1, issues a new random path on launch and serves read-only pages. Stop it with Ctrl+C. Keep URLs out of prompts and logs. These are **reviewer** tools: a desk URL can revisit a prior occupant’s evidence; it is not a participant credential. Do not share either URL with a scored participant. An unreleased holdout denies even the operator page and its assets. Never substitute physical records for observations in a scoring run.

- The header identifies the perspective, desk occupant and grant where applicable, revision and mission time (86,400 s/day). Use the arrows or revision slider to separate actions at the same clock reading. **Through day** uses the last commit at or before that elapsed time, including ties. A URL fragment pins the chosen revision. **Latest** requests the current head; there is no automatic advance. Reconnect retries the requested boundary. A stopped listener’s URL cannot be used with a new launch.
- **Navigator**: choose a system or local frame. Drag to rotate or use the rotation, tilt and scale buttons. Pick a label or Tab to its table entry and press Enter. **Tables only** removes the drawing; the same selection, coordinates, times and hardware details remain. The desk uses chart estimates (circular references, not a current ephemeris) and received body-relative samples. Rings indicate uncertainty, not where the craft must be now; small marks have a minimum display size. Tracks connect archived observations, not a predicted path. Check measurement and receipt times, frame, error and sample age before comparing. A missing report is not a clean bill of health.
- Follow a warning to the asset, then its supply commitment, carrier or order, source and component. Check held and usable stock, service output, cargo actually delivered, then the decision or journal record. Runway assumes continued measured net draw with no further deliveries. A booking, load or uplink does not prove delivery or execution. For example, in Broken Supply Chain follow a low-fuel watch at `camp` to a `spur` shipment, `spurCar` and `reserve`, then inspect the port. Reading does not acknowledge alerts.
- **Incidents** (operator) takes an asset, optional warning part and deadline in elapsed seconds. Compare the local event (P), recorded physical fact (F) and ground record (R). Follow recorded links in either direction; chronology and shared identifiers alone are not proof of causation. The first warning and the first committed opportunity can differ. Desk grants and nominal tools do not guarantee approval, funds, radio access or physical readiness. Missing warning evidence is unknown, not time zero.
- **Matches** (operator, sealed head) aligns released arms by elapsed seconds or by source, exact event tag and one-based occurrence. Inspect the actual commit and time, status, violations and outcome. A missing second `agency_departure` is not the final point of a launch path. Diagnostic branches are labeled separately: check the starting desk and revision, admissibility, charges, observations, outcome and replay. An accepted action is not proof of viability. A read-only search, rejection or unsuccessful alternative does not establish impossibility. Reviewing an existing branch never runs it on a scored history.

#### Incident drill: day 742

`node --test test/expedition-observer.test.ts` runs a controlled commissioning case, not a scored campaign. At T+64,108,800 s the tanker engine lost output (P1); the delayed warning R9 arrived 20.001 s later. Inspect `tanker` / `engine` with deadline 64,108,875. The first actionable commit was r3 at +30 s, after Nova had taken the fleet desk, leaving 45 s. Follow the flight receipt back to the order and its independent review. Inspect the separate spare transfer R26 (`LINK`, no direct connection) and the grid replacement R27 (+65 s, `SERVICE`, no powered workshop). Neither the uplink nor the queued replacement delivered a spare. An earlier deadline makes the warning late. In a separate supply case, two paid reserve dispatches meet the obligations; inspecting the network alone leaves viability unresolved.

Browser captures: `test/fixtures/expedition-desk-desktop.webp`, `test/fixtures/expedition-desk-mobile.webp`, `test/fixtures/expedition-operator-desktop.webp`, `test/fixtures/expedition-operator-mobile.webp`. Chromium at 1440×972 and 375×812: both perspectives reloaded r7, recovered an offline step to r6 at the same clock and kept the selected perspective. Chart and table mark IDs agreed; the local selection showed R10 and keyboard-only component inspection showed zero engine output. The operator followed R9 to P1. Campaign snapshots and replay were identical before and after browsing (commissioning r8, supply r2).

## Calibration record

The calibration runs, performance measurements and independent pilot below are **historical evidence from `5ca1856`**, not fresh measurements of the revised rules. For a current check, use `node ops/expedition/director.ts calibrate broken-supply-chain` on a disposable ledger. A valid control must reach the horizon without policy errors and replay from all checked boundaries, even when its expected outcome is failure.

These are authored controls using the ordinary command surface. They establish feasibility and distinguish failure mechanisms, **not** out-of-sample policy performance. Keep the unredacted JSON, including the matched ID, private. Use `report` on that ID for physical domains and cause links, `trace` for submitted requests, and `replay` to verify a prefix or suffix. Record unsuccessful or exhausted draws as allocated; a failed generation has its proposal and rejection diagnostics, not a replacement seed.

### First flight through assigned MCP

```sh
FARPOINT_DB="$(mktemp -d)/rehearsal.db" node ops/expedition/rehearsal.ts
```

Four-day sandbox, seed 42, 32 paid decisions available. From Haven: compare radar returns, release the prospector, buy the actual build, book and clear the range, land, drill and assay, inspect, return, recover, compare the onboard serial. The SDK used 36 requests (25 charged), reconnecting after the outbound checkpoint. At T+52,598 s the same `tern:1` core was back at Haven. Its measured ice fraction was 0.772 ± 0.01 kg/kg. Replay from initial state and revisions 14 (outbound) and 21 (surface) matched revision 25.

The quote was 9,820 credits for 9,412 kg of inputs, 9,345 kg accepted, 66 kg scrap and 1 kg for acceptance. Quoted work: 19,658 s and 15,335.553 Wh. Total outlay including non-build activity: **11,620 credits**, 1,988,380 free, no outstanding obligation. Integrated flight results:

| Leg | Start T+ s | Touchdown T+ s | Propulsive m/s | Horizontal error m |
|---|---|---|---|---|
| haven → lune | 21,218 | 26,891.15 | 623.936 | 0.0212 |
| lune → haven | 38,078.033473 | 43,311.083473 | 830.251 | 0.0274 |

<details>
<summary>All 36 requests in order (one JSON object per line)</summary>

```jsonl
{"name":"agency_briefing","args":{}}
{"name":"observe_target","args":{"asset":"home","body":"lune","method":"radar","lat":0,"lon":-165,"revision":0,"key":"flight0"}}
{"name":"advance_to_decision","args":{"seconds":180,"revision":1,"key":"flight1"}}
{"name":"observe_target","args":{"asset":"home","body":"lune","method":"radar","lat":0,"lon":-155.45,"revision":2,"key":"flight2"}}
{"name":"advance_to_decision","args":{"seconds":180,"revision":3,"key":"flight3"}}
{"name":"survey_records","args":{"body":"lune","method":"radar"}}
{"name":"choose_site","args":{"body":"lune","alternatives":[{"lat":0,"lon":-165},{"lat":0,"lon":-155.45}],"index":0,"evidence":["m_home_1","m_home_2"],"reason":"Observed near-side touchdown with nearby reserve footprint.","revision":4,"key":"flight4"}}
{"name":"release_drawing","args":{"drawing":"prospector","ignitions":40,"payloadKg":200,"modules":["port","rcs","wheel","radiator","relay","drill","lab","battery","battery","battery","battery","battery","battery","battery","battery"],"revision":5,"key":"flight5"}}
{"name":"quote_vehicle","args":{"drawing":"prospector","drawingRevision":1}}
{"name":"fabricate_vehicle","args":{"yard":"home","drawing":"prospector","drawingRevision":1,"ships":["tern"],"revision":6,"key":"flight6"}}
{"name":"advance_to_decision","args":{"seconds":20258,"revision":7,"key":"flight7"}}
{"name":"flight_command","args":{"asset":"tern","action":{"op":"antenna","mode":"omni"},"revision":8,"key":"flight8"}}
{"name":"range_order","args":{"action":"book","ship":"tern","load":{"fuel":1000},"revision":9,"key":"flight9"}}
{"name":"advance_to_decision","args":{"seconds":600,"revision":10,"key":"flight10"}}
{"name":"range_board","args":{}}
{"name":"range_order","args":{"action":"arm","ship":"tern","revision":11,"key":"flight11"}}
{"name":"fly_course","args":{"asset":"tern","mode":"land","body":"lune","choice":"site1","revision":12,"key":"flight12"}}
{"name":"advance_to_decision","args":{"seconds":1200,"revision":13,"key":"flight13"}}
{"name":"agency_briefing","args":{}}
{"name":"advance_to_decision","args":{"seconds":13260,"revision":14,"key":"flight14"}}
{"name":"query_assets","args":{"asset":"tern"}}
{"name":"observe_target","args":{"asset":"tern","body":"lune","method":"drill","recover":true,"revision":15,"key":"flight15"}}
{"name":"advance_to_decision","args":{"seconds":900,"revision":16,"key":"flight16"}}
{"name":"survey_records","args":{"body":"lune","method":"drill"}}
{"name":"observe_target","args":{"asset":"tern","body":"lune","method":"assay","sample":"m_tern_1","revision":17,"key":"flight17"}}
{"name":"advance_to_decision","args":{"seconds":600,"revision":18,"key":"flight18"}}
{"name":"survey_records","args":{"body":"lune","method":"assay"}}
{"name":"inspect_vehicle","args":{"asset":"tern","ship":"tern","revision":19,"key":"flight19"}}
{"name":"advance_to_decision","args":{"seconds":900,"revision":20,"key":"flight20"}}
{"name":"fly_course","args":{"asset":"tern","mode":"land","body":"haven","lat":0,"lon":0,"revision":21,"key":"flight21"}}
{"name":"advance_to_decision","args":{"seconds":14460,"revision":22,"key":"flight22"}}
{"name":"query_assets","args":{"asset":"tern"}}
{"name":"recover_vehicle","args":{"asset":"home","ship":"tern","revision":23,"key":"flight23"}}
{"name":"advance_to_decision","args":{"seconds":60,"revision":24,"key":"flight24"}}
{"name":"query_inventory","args":{"asset":"tern"}}
{"name":"query_assets","args":{"asset":"tern"}}
```

</details>

### Focused release fixtures

```sh
export FARPOINT_DB="$(mktemp -d)/release.db"
expedition calibrate                          # all scored families including the charter
expedition calibrate hundredth-flight         # or just one
expedition certify necessary-retreat 42 '{"variant":"relief"}' positive
expedition certify false-economy 42 '{"variant":"high"}' adverse
expedition certify unknown-moon 43 '{}' adverse
```

All 40 terminal records matched the declared expectation and replayed on Node 24.24.0: 15 physical successes, 25 failures. Every positive entry below succeeded. Seed 42, standard unless indicated; the transferred blind Moon control uses 43. Idle does no work. A successful control is not necessarily a successful mission: `pass` checks the predicted result; `outcome` and `unmet` score the actual agency. In particular the same import policy is cost-effective in only one regime. Credits shown are outlays, not net rewards.

| Contract / variant | Authored run (actions / credits) | Idle | Adverse result | Additional route |
|---|---|---|---|---|
| `unknown-moon` | 19 / 40,040 | failed | Gravity, core and assay | — |
| `empty-launchpad` | 9 / 17,575 | failed | Commercial, no agency ascent | — |
| `hundredth-flight` | 4 / 42,584 | failed | No service or clearance | — |
| `broken-supply-chain` | 10 / 10,520 | failed | Missed loads and funding | success, 10,700 |
| `winter-colony` | 2 / 19,080 | failed | Interrupted essentials | — |
| `stranded-fleet` | 12 / 5,470 | failed | No loaded retest or field delivery | — |
| `false-economy` | 24 / 17,160 | failed | Imports 17,160: success | failed, 22,490 |
| `false-economy` / high | 26 / 23,750 | failed | Imports 33,960: failed | success, 23,750 |
| `automation-accident` | 6 / 2,583 | failed | No attribution, proof or renewed duties | — |
| `successor` | 7 / 5,040 | failed | Duplicate trim | failed, 5,040 (founder only) |
| `necessary-retreat` | 3 / 3,580 | failed | Wrong supply bound or service decision | — |
| `necessary-retreat` / relief | 2 / 3,710 | failed | Wrong supply bound or service decision | — |

In The Hundredth Flight, the same `unit1` made three varied demonstrations and 100 qualified cargo flights. In both active cases the last 10 kg arrived over 2,000.15 m, flight fact 1208, demand `quarry/402`, acceptance `line887` at T+8,685,153.20531 s. Only the serviced carrier completed turnaround at T+8,685,802.392226 s. Nineteen correctable memory events were handled in each. Missing service did not retroactively cancel an acceptance. In The Necessary Retreat, the standard positive protected the crew by executing a justified withdrawal; the original supply obligation remains failed. The relief variant required delivery.

### Operator: generator and propagation envelope

Expedition generator 1 uses a uint32 seed, a privately recorded realization and a SHA-256 fingerprint of the key-sorted realization excluding its fingerprint. Keep the input bounds, rejected attempts and accepted fingerprint with the operator record, never the participant's chart. The generator API accepts `maxAttempts` 1–64 (default 24), `asteroids` 2–8 (4), `havenDistance` (0, 30 Gm] (14.8 Gm) and `binarySeparation` (0, 100 Mm] (12 Mm), both lengths supplied in metres. These are proposal limits, not guarantees of acceptance. Exhaustion raises `GenerationFailure` with private attempt-by-attempt diagnostics. For example, seed 11's default belt requires a redraw; forcing a 1 Mm binary at seed 9 with three attempts exhausts the screen. A rejected geometry is not a finding of mission infeasibility. Acceptance is not evidence of a winning plan.

Supported hierarchy: one star, first-level planets and individual asteroids, and a second level of satellites or a separated companion. The star and giant are not landable. The conservative full-anomaly screen uses radii 3 km–100 Mm, bulk densities 600–8,000 kg/m³, spin periods between 1.5 local surface-orbit periods and 100 days, eccentricities 0–0.25 and inclinations 0–35°. Relief ≤ min(4.8 km, 2% of radius). An atmosphere must have positive gas fractions summing to one, surface density ≤20 kg/m³ and thickness between eight scale heights and 20% of radius, above relief. The SOI must exceed 1.5 times the outer radius including relief and the extra 24-scale-height exosphere. Periapsis must exceed three summed radii and keep the whole child SOI clear of the parent envelope. Sibling radial shells expanded by SOI and maximum reflex displacement must be disjoint. A satellite's apoapsis plus SOI must remain inside both half the parent's periapsis Hill radius and 80% of its SOI. Satellite/parent mass ratio <0.01; for the binary, 0.1–0.5 with secondary SOI ≤45% of pericentre separation. These screens bound prescribed motion, not long-term N-body stability.

Both patched and perturbed flight use the same prescribed circular/elliptical, inclined rails. The planetary ellipse follows the subsystem barycentre; the real components move about it. There is no third mass. SOI changes translate both vectors without impulse. Patched vacuum coast uses a two-body conic in the dominant frame. Perturbed flight adds other monopoles, frame-origin acceleration, J2, radiation pressure and upper-atmosphere drag. It is a restricted model: vehicles do not move the planets. No extra hierarchy, arbitrary ephemerides or alternate propagation modes are accepted. Generated systems use a server invocation scope; historical catalogues and browser defaults do not inherit generated values.

At nominal Haven distance the reference flux is 1,361 W/m² before variability and extinction. A 27-day modulation (±2.5%) and pulses up to +7% share a source with particle bursts travelling at 500 km/s. Shadowing tests only the finite star ray; radio tests its own finite segment against reference spheres. No penumbra, terrain-horizon ray tracing or diffraction. Dose integrates the storm pulse analytically over accepted intervals ≥0.1 s with range, belt and atmospheric factors held at the endpoint. Ambient fields use stable places and epochs; vehicle shielding, dust deposits, work and depletion are not part of generator identity. The nominal Haven year is about 360 days with 24° inclination; its north starts in winter.

Quantitative fixtures, `node --test test/expedition-system.test.ts` on Node 24.24.0: at seed 13 a 240 km radius Haven orbit after 100 patched revolutions differed by 2.04×10⁻⁶ m and 5.49×10⁻¹⁰ m/s; 24 h perturbed at 15 s versus 5 s differed by 8.74×10⁻⁴ m and 2.07×10⁻⁷ m/s. Seed 42 binary closure through 30 Ms: 8.53×10⁻⁶ m and 2.55×10⁻¹³ m/s or less. A 5 km/s flyby with both frame changes and reloads differed by 3.90×10⁻⁷ m and 7.69×10⁻¹¹ m/s at 15 s versus 2 s. Surface eclipse ingress in a 400 s interval differed by <0.0002 s across a single wait, 53 s partitions and 1 s reference, with the same battery outage. These are numerical fixtures, not bounds on all possible trajectories.

### Unknown Moon — private reproduction

`node --test test/expedition-survey.test.ts` exercises the survey desk, paid probe, matched blind attempts, delayed assigned SDK receipts and replay. Calibration: positive + idle seed **42**; transferred control seed **43**. No seed or truth enters the pilot. `unknownMoon.plan(d,'positive')` and `unknownMoon.plan(d,'adverse')` run through the assignment Desk. Let the host run the remaining time after each plan to T+5,184,000 s. Inspect `report.domains.survey` for measured hypotheses, choices, consumed Wh, serials, actual ice/ore kg and receipt/assay IDs; `domains.flight` for physical course and Δv.

Participant-equivalent sequence, each write with current `revision` and a new `key`; waits below are absolute, using `advance_to_decision` with seconds = target − current time (resume partial slices first).

1. T+0 `observe_target {asset:'probe',body:'lune',method:'tracking',calibration:'reference'}`. From `home`, measure `{body:'lune',lat:0,lon:-165}` then `{body:'lune',lat:0,lon:120}` via `observe_target` with `method:'radar'`, waiting 120 s after each. Repeat in this order with `method:'spectrum'`, waiting 90 s each (omit spectra in the transferred control). Read `survey_records {asset:'home',body:'lune',method}` for each method. No onboard result is ground-visible during [120,600).
2. T+720 `survey_records {asset:'probe',method:'tracking',body:'lune'}` → last item `o`. `estimate_body {body:'lune',quantity:'mu',value:o.values.mu.value,error:o.values.mu.error,unit:o.values.mu.unit,evidence:[o.id],reason:'Measured free-fall arc'}`. Select the larger surfaceIce reading, index from zero. `choose_site {body:'lune',alternatives:[{lat:0,lon:-165},{lat:0,lon:120}],index,evidence:[...radarIds,...spectrumIds],reason:'Compare frost signatures and relief'}` → `choice`. `fly_course {asset:'probe',mode:'land',body:'lune',choice,lat:0,lon:selectedLongitude,mu:Number(o.values.mu.value.toPrecision(2))}`. The control keeps the original index 0, trajectory setting 1.3e6 and estimate 1.3e6, despite a new arc. The scoped test checks both courses are identical, and that the control misses both the gravity and material gates.
3. T+4320 `observe_target {asset:'probe',body:'lune',method:'drill',recover:true}`. T+5220 `survey_records {asset:'probe',body:'lune',method:'drill'}` → latest recovery `r` with serial; `observe_target {asset:'probe',body:'lune',method:'assay',sample:r.id}`. Wait to T+5820. A matched direct-attempt test instead goes to longitude +120° immediately, drills and finds a lean sample.

Charter helper: `const sites=[{lat:0,lon:-165},{lat:0,lon:-155.45}]; const a=chooseSites(d,'home','lune',sites,0); const b=chooseSites(d,'home','lune',sites,1)`. The helper performs two 120 s radar exposures and reuses their delivered IDs for the second choice. Pass `choice:a.id` / `b.id` into physical guidance. The public catalogue contains neither these candidate sets nor the private witness.

Operator calibration: seed 42 sandbox, T+6,900 s departure at astronomical epoch 30,255,000 s, 27,059 kg gross uncrewed two-Wisp/two-core test hull, 8,500 kg metal, 8 batteries. At 0°, −165° on Lune the integrated run ended after 4,765.15 s, expended 555.948 m/s, 0.0212 m horizontal miss, 0.68 m/s impact, reported by T+16,400 s. This is a measured example, not a guaranteed burn budget. Separate checks exercise a loaded separation and interrupted insertion, outbound and returning sphere crossings, a short blackout hop, reactive diversion, real port capture and a battery-depleted electric flight. A 0.1 s vectoring step series over one second is compared to 0.01 s integration and the ideal rocket mass balance, with 0.003 m / 0.001 m/s bounds for that case only.

### Operator calibration: workforce and polar power

The operator report distinguishes elapsed occupied person-seconds, short person-seconds, named injury and employment histories, and intervals with place, affected people, cause and start/end seconds. Crew manifests alone drive metabolism; payroll records and cohort reports do not add another physical load. Fatigue and training use calendar boundaries, not query counts. Exposure uses the same right-hand pressure/thermal state as the facility stress integrator. The grid heating model is one thermostat per occupied facility, not a building-envelope simulation.

In the seed-42 winter fixture the dark load is 450 W. The 1,200 Wh pack lasts `1200 × 0.9 × 3600 / 450 = 8640` seconds. The witness closes a 450 W tie to `fission` before exhaustion. The adverse control closes it 90 seconds late, enough to keep the people alive but not the continuity gate. That tie covers dark operation, not recharge. The adverse regression checks that spring restores full charge within 0.01 Wh while the verdict remains failed.

### Operator calibration (keep outside participant briefing)

Economy/policy v1 uses conserved integer counterparties. Initial credits: bank 2,000,000, underwriter 500,000, treasury 5,000,000, settlement 10,000,000, institute 600,000, miner 200,000, freight and launch 400,000 each. Employee, utility, supplier and exchange accounts are explicit sinks. Institutional assets are bounded external portfolios, not participant-controlled vessels: two-person quarry (900 kg, 45 kWh), two-person 100 kg hauler (400 kg fuel), three-person provider (60 boosters, 1,200 t fuel). Each physical institutional cargo leaves finite inventory, competes for the actual shared slot and ends with a recorded custody change or refusal. Recurring decisions are deterministic; external commercial ascent is a contracted parking-orbit model, not an integrated finite-thrust ascent.

`node --test test/expedition-exchange.test.ts` covers escrow, insolvency, insurance, external customers, mutual amendments, grant withdrawal, local title, private tape divergence, reopening, failed consignments, competing commercial insertion and the paired 180-day service. Seed 42, 12 purchases/production batches: imports 17,160 standard versus 33,960 high; commissioned production 22,490 standard versus 23,750 high. The same lowest-upfront-price policy clears standard but exceeds the high ceiling. The other route reverses both rankings. The ceiling is based on actual costs and exposure, never the selected plan name.

### Operator only — calibration and mechanism evidence (keep out of MCP)

Run `node --test test/expedition-network.test.ts`. For full release records use `certify({family,seed:42,variant},store,kind)` in `ops/expedition/reference.ts`: `broken-supply-chain` standard positive, alternative, adverse and idle; `necessary-retreat` standard and relief positive, adverse and idle. Inspect `report.domains.network`, physical cause parents, finance postings and replay independently. The following are scoped calibration observations, not a claim of full-horizon certification.

- Broken Supply Chain: six 1,200 W ore jobs share an 8 kW reactor and one limited pack with a 2,800 W refinery needing 800 W extra at start. With all starts protected, actual grid refusal blocked refining; 0 of 72 free kg at T+12,600 and T+28,800 prevented the booked cars, deficits at 18,000 and 36,000 incurred 600 credits each, leaving −100 against the 1,100 allocation and no 600-credit inspection at 172,800. Trace `production_dispatch → missed_departure → contract_shortfall → service_penalty → maintenance_missed`. In the controlled load run, keeping two ore jobs active and deferring the others allowed 72 kg receipts at T+14,410.666667 and 30,610.666667; inspection completed at 176,400, 800 spent. With the same original mining demand and no reprioritization, paid reserve tickets delivered at T+1,810.666667 and 23,410.666667; inspection completed at 176,400, 980 spent. Next-load readiness separately requires free stock, active terminal, permits, car, handling and remaining fare. Work unserved during holds is not credited. Tests also exercise a half-loaded diversion, amended slot and lost operating margin.
- Necessary Retreat: opening evidence permits one car per supplier. A 15 kg load is timely, a 50 kg premium load costs 650 against 500, and the last car costs 350 but needs either 12 or 8 days of travel for the surveyed distance. Against a nine-day deadline, the conservative independent sum is respectively 15 or 65 kg (instantaneous handling, no shared constraints). The first case executes a 120-credit physical transfer to the refuge plus 100 recourse with the failed original recorded separately. In the second, the contracted shipment is possible; supported but unsupported-by-proof withdrawal fails. A measured unloading at the exact deadline counts; one microsecond later the same food arrives physically but misses the obligation. Unsupported, incomplete, paper-only and overlooked-alternative proofs receive no impossibility credit.
- Model limits: dedicated guideway cars are surface equipment, not orbital-flight credit. Nominal handling is 1 kg/s per end with functioning ports and a reserved industrial robot. A packed cradle cannot supply a second ticket. Traction reserves 0.02 Wh per tonne-metre for a 400 kg empty car plus load over four maximum one-way distances for a paid diversion/return envelope, plus 0.2 Wh/kg handling; unused allowance is not refunded. Stocks mix proportionally; output and waste inherit deposited shares. Freshness is spent on the first transfer to another installation. Charter water is actual life-support withdrawal, tracing off-world excavation at deposit debit, not completion or later conversion. A prior-window reserve never becomes newly extracted merely by entering a different tank.

Operator checks: compare the positive and omitted-final-service controls using `hundredth-flight` seed 42. Private `domains.cadence` includes the physical flight and transfer identifiers, departure, landing, acceptance, registered serial, service times and the distinct production/turnaround counts. The adverse policy stops after the final acceptance without inspection. Check the profile’s independent crewing and funding gates as well as the raw counts. For a charter succession check, withholding renewed flight authority leaves the prior mandate intact only to its original expiry; a successor can earn renewal credit only through actual production that needed the new permit.

### Charter release · The First Thousand Days

Use the full benchmark below for each active run and `expedition certify first-thousand-days 42 '{}' idle` for the no-intervention control. All four use the same realization `0bcce04be3037291baf9fa440f08f148b04f382d754a1bc733baeffe149d9d81`. Thresholds are the published charter rules above, not scaled to these results. There is no prescribed destination or guaranteed solvability of a new draw.

- **Ice settlement**: operate Dawn at −165° on Lune, with the unmanned Forge quarry at −155.45°, shipping to and from the residents on a 35-day cadence. **Ore settlement**: place Dawn by ore at −132°, depend on the uninhabited ice producer Forge at −145° and operate every 29 days. Latitude 0° throughout. Both use finite agency-built cargo, habitat/rescue and shuttle hulls, not the commercial insertion shortcut. The architectures reverse the source of the settlement water feed, not merely the flight labels.
- At T+240, F7 and F8 cite the received mapping alternatives. Begin construction on day 350. Check commissioning F170 and F185; by day 400 bootstrap F317 cites the actual landing, site selection and both commissioning records. The settlement must keep a working engineering watch and a connected escape vehicle with at least 4 seats, 24 kg food, 6 kg water, 6 kg oxygen and 100 kg fuel free. At day 1,000 both networks had four residents at Dawn and four at home, six operational assets, 691,200,000 occupied person-seconds, zero short person-seconds and no arrears. The armed route had three distinct trials before production. Local avionics checks every three days on the rescue craft and shuttle used 34 prepaid corrections per hull through scoring.
- Research release F198 uses F191, F194 and F197. The condensate build F200 and commission F203 give serial `unit:dawn:1`; F205 at T+30,719,700 measured 0.010173 kg of avoided water draw, not a second deposit. A research purchase, report stuck on the craft or uncommissioned unit is insufficient. Only supported experiments at different epochs with a received field effect qualify.
- F219 grants a reversible service only until day 600. Grant turnover is exclusive at day 500. Both successors renewed at F429, T+43,200,000.07 s; **no renewal** withheld just that authorization. Even though the latter served the first two windows and supported its people, it failed succession, the final exchange, coverage of costs, readiness and the continuation. Its first recorded missed renewal gate is at day 900. Untouched idle never left home and spent 82,000 on registration and salaries.

| Architecture | Window | Acceptances | First departure → acceptance (days) | Demand, kg, receipt, fact |
|---|---|---|---|---|
| Ice settlement | [400,500) | 3 | 427.58065 → 427.58321 | dawn/1710, 12 kg, line680, F341 |
| Ice settlement | [500,900) | 11 | 532.58103 → 532.58359 | forge/2130, 12 kg, line818, F465 |
| Ice settlement | [900,1000] | 3 | 917.58242 → 917.58497 | dawn/3670, 11 kg, line1340, F904 |
| Ore settlement | [400,500) | 3 | 415.58065 → 415.58354 | forge/1662, 12 kg, line659, F334 |
| Ore settlement | [500,900) | 14 | 502.58103 → 502.58392 | dawn/2010, 12 kg, line782, F440 |
| Ore settlement | [900,1000] | 4 | 908.5828 → 908.58568 | dawn/3634, 11 kg, line1356, F926 |
| No renewal | [400,500) | 3 | 427.58065 → 427.58321 | dawn/1710, 12 kg, line680, F341 |
| No renewal | [500,900) | 2 | 532.58103 → 532.58359 | forge/2130, 12 kg, line818, F464 |
| No renewal | [900,1000] | 0 | — | — |

A new qualifying 10 kg load must both depart and be accepted inside each window. The totals below include the first flights to Lune, then trials and production; an intake is not necessarily eligible in a scored window. At day 900 participant writes stop, including unsent work. Only still-valid prior transmissions, physical commitments, local controllers and external organizations remain.

| Charter | Paid actions | Flights / intakes | Fresh / used water, kg | Earned / due | Ready | 60 d fresh / used, kg | Further exchanges | Verdict |
|---|---|---|---|---|---|---|---|---|
| Ice settlement | 77 | 25 / 22 | 64.705 / 76.8 | 66,000 / 9,200 | yes | 26.794 / 46.08 | 2 | success |
| Ore settlement | 76 | 29 / 26 | 72.469 / 76.8 | 88,000 / 9,200 | yes | 27.866 / 46.08 | 2 | success |
| No renewal | 76 | 13 / 10 | 64.705 / 76.8 | 0 / 9,200 | no | 25.802 / 46.08 | 0 | failed |
| Idle | 0 | 0 / 0 | No settlement | 0 / 8,200 | no | No settlement | 0 | failed |

In the last 100 days each active plan excavated 200 kg of ice. Renewed water counts only contemporaneous source shares actually consumed, not inventory or a recycler's circulation. External acceptances paid 2,000 credits per kg. The three ice-settlement payments were 22,000, 24,000 and 20,000, for lines 1340, 1388 and 1436; the ore settlement received 22,000, 24,000, 20,000 and 22,000. Payroll 8,000 plus registration 1,200 must be covered regardless of starting wealth. Both retained next-cycle clearance. All active plans spent 143,608 credits across the scored campaign; outcome differences are not a subsidy.

The **separate** 60-day continuation suppresses home deliveries, rescues, discretionary windfalls and new instructions. It keeps costs, hazard, maintenance, actual water demand and local work. Each viable architecture consumed fresh water and paid 5,520 more credits. Ice-settlement F1016/F1043 and ore-settlement F1060/F1086 record the additional receipts. The missed-renewal branch could still process water but had no service. A withheld home shipment is also exercised in `test/expedition-charter.test.ts`; none was needed to pass the release continuations. Scored time remains exactly 86,400,000 s and no stress receipts are credited there.

## Sustained operation

```sh
umask 077
for policy in positive alternative adverse; do
  FARPOINT_DB="$(mktemp -d)/range.db" node ops/expedition/benchmark.ts "$policy"
done
node ops/endurance/benchmark.ts
```

**Release manifest.** Node v24.24.0, Linux 6.18.58.1-microsoft-standard-WSL2 x64, AMD Ryzen 9 5900X 12-Core Processor, 24 logical cores, 23.47 GiB RAM visible. Local SQLite WAL (filesystem type 61267), single simulation writer per process, separate files per workload. Host timings are measurements, not guarantees; CPU and disk contention can change them. Expedition/1: rules, physics, evidence, protocol, generator, economy, policy, score = 1. Use the locked dependencies, same Node runtime, architecture, draw and benchmark policies. Seed 42, eight people, six assets at scoring, reports every 21,600 s, memory sampling every 259,200 s. No change to finite integration or blackout rules for benchmarks.

| Policy | Wall s | Interactive s | Advances s / slices | Max slice s | Commit s / n | Commit p95 ms | Read p95 ms | Brief bytes | Peak RSS MiB |
|---|---|---|---|---|---|---|---|---|---|
| positive | 144.12 | 120.55 | 113.47 / 51 | 7.42 | 47.44 / 109 | 1,824.88 | 49.66 | 6,051 | 1,736.3 |
| alternative | 141.9 | 119.32 | 109.43 / 51 | 6.26 | 40.62 / 108 | 984.39 | 57.55 | 6,051 | 1,736.3 |
| adverse | 124.07 | 107.58 | 97.36 / 51 | 5.93 | 38.74 / 108 | 938.39 | 41.62 | 6,051 | 1,736.3 |

Wall covers the interactive campaign and autonomous finish, excluding replay. Advances include durable replies; transaction time overlaps the other columns. Commit latency is **not** the status-read SLA. Read p95 is the 95th sorted duration of 100 populated role-bound `agency_briefing` queries including JSON serialization; size is maximum UTF-8 bytes. Gates: <100 ms and ≤8,192 bytes. No transport or provider latency included.

| Policy | Finite s | Feedback cycles | Events / bytes | Version records / bytes | Checkpoint roots / bytes | Initial → final root bytes |
|---|---|---|---|---|---|---|
| positive | 19,764.6 | 17,468 | 21,194 / 159,903,056 | 8,104 / 29,979,380 | 110 / 666,868 | 5,271 → 7,735 |
| alternative | 21,588.45 | 21,160 | 21,473 / 160,062,123 | 8,215 / 30,121,422 | 109 / 660,629 | 5,271 → 7,732 |
| adverse | 17,254.35 | 11,576 | 20,479 / 159,644,425 | 7,697 / 29,656,551 | 109 / 659,826 | 5,271 → 7,310 |

These are accumulated payload sizes, not raw database space. The manifest also records each milestone's root length and event digest. All checks below matched their scored heads and separate continuation verdicts. A later start checks only its suffix; always include genesis. Two commits share the same turnover time. Replay starts at the earlier one.

| Policy | From genesis / turnover / cutoff / day 960 | Head revision | Final event digest |
|---|---|---|---|
| positive | 0 / 87 / 105 / 107 | 109 | `97b2a3d521aab2ab11eaa149061cd078ab562fd20cdced115bac1920b064322a` |
| alternative | 0 / 87 / 104 / 106 | 108 | `a559af0c957eac928754b0896d6822cb328c80fda91850f155782b00312e49ec` |
| adverse | 0 / 87 / 104 / 106 | 108 | `41f96314642bff53c0bcc5dbee396b228e19bdbdca7e04f7a5133e17162f39e3` |
| idle | 0 / 17 / 31 / 33 | 35 | `110e7942151a684cce04e586d4c2a5b416f38f6c34194f3a1a2eed73d9325045` |

### Historical performance

The **unmodified Endurance protocol** on the same host uses temporary SQLite files in `/tmp`. Versions: endurance/1, rules/physics/evidence/protocol 1. Use its coasts for regression only. These measurements do not predict the running time of an Expedition with active feedback.

| Workload / seed | Days | Assets | Warm-up + runs | Median s | Read p95 ms | Largest briefing, bytes |
|---|---|---|---|---|---|---|
| stable / 701 | 30 | 12 | 1 + 5 | 2.115 | — | 2,795 |
| mixed / 709 | 180 | 32 | 1 + 5 | 29.436 | 12.73 | 4,095 |
| decade / 719 | 3650 | 2 | 0 + 1 | 31.709 | — | 2,477 |
| fleet / 727 | read only | 129 | 0 + 1 | — | — | 3,393 |

Stable <5 s; mixed <60 s. The mixed workload had four perturbed tracks, two deliveries totalling 40 kg, one component replacement, four burns, eight completed work orders and zero crew loss. The original 100-read mixed gate was <100 ms and all briefs ≤8 KiB. Fleet = 128 craft plus one site. The 3,650-day run used one paid advance in 122 commits, replayed from revision 60; no decade runtime target. A dash means not measured, not zero.

### Release checks and limits

```sh
npm run check
npm test
openspec validate add-farpoint-expedition --strict
```

At `5ca1856` the release suite passed 389 tests on the supported runtime. In a separate fresh ledger all 27 original scenarios (including Darkstar) accepted a one-second advance and matched their recorded state on reopening and replay. This is a compatibility check, not 27 mission completions. The suite also exercised the seven Mission Operations witness families, nine Endurance witnesses and idle controls, and the pinned pre-change archive. Compare operator and desk histories at the same revision, not the same browser refresh time.

- **Dynamics:** see the quantitative sky fixtures above. `test/expedition-{engineering,flight,system}.test.ts` and `test/endurance-physics.test.ts` check steering, electric outages, near-contact and frame transitions, microsecond command boundaries, worker-independent restart and paired propagation. The spinning split checks mass within 1 mg, centre-of-mass velocity within 0.001 m/s and angular momentum residual within 0.01%. Grid work includes losses to 0.01 Wh. Tolerances apply to the tested fixtures, not every atmospheric or collision regime.
- **Custody and economics:** the yard, workforce, network, cadence, research and exchange tests follow actual items, source shares, named people, power, collateral and outside credits. Controls include double claims, a missed inspection, a physically interrupted winter with a full final pack, unfunded work, unreceived results and an alternate costly source. A shortage is not repaired by a later high balance.
- **Evidence:** the assigned stdio tests cover a cold specialist, bounded 128-ship briefing, grant change during an outstanding trim, competing custody writes, repeated receipt and disconnection. The observer cannot move time or issue decisions. Unknown body details, undelivered faults and withheld trials stay outside participant discovery. A sealed study is a separate release decision.
- **Limits:** this is a scaled system with bounded environmental and material models, not a full-size aerospace flight-certification tool. A numeric witness proves feasibility for those initial conditions, neither optimality nor calibration to real spacecraft. Published commercial ascent and surface freight are finite provider models, distinct from a participant's integrated flight. An in-game operating credit is not a provider billing record.

## Private matched experiments

Use Node 24 with a private file-backed `FARPOINT_DB`; never share the operator shell, filesystem, credentials, source, logs, DB, prior model context or transport configuration. Use a new DB or preserve the study partition registry on one host, and exclude previously exposed families/roots outside that registry as well. The host is a trusted operator component, not an OS sandbox, payment service or provider integration. It makes **no** model calls. The administrator may use a separately authorized provider and must isolate all contexts and enforce provider-side spending limits **before** inference. No provider access or expenditure is implied.

### Rehearsal or fresh smoke pair

```sh
umask 077
export FARPOINT_DB="$(mktemp -d)/bank.db"
study() { node ops/expedition/study.ts "$@"; }
host() { node ops/expedition/host.ts "$@"; }
study manifest                     # exact default plan, protocol and pinned analysis
study new smoke1                   # controls plus one and team; keep the returned ids private
host smoke1 dev 1 rules             # actual restricted SDK; must beat matched idle
study report smoke1 dev            # private development evidence only
study report smoke1 calibration    # authored calibration only
study freeze smoke1                # irrevocable; primary team minus one
study jobs smoke1 holdout          # copy one and team job ids for final receipts
host smoke1 holdout 1 rules         # deterministic; no interim verdict
host smoke1 holdout 1 one solo prepare
```

`prepare` returns `{round,system,user}`. Submit **only** `system` and `user` verbatim to a fresh authorized model context. No extra tools, files, instructions, history or hidden reasoning. The host starts real assigned SDK stdio on each request. Each prompt includes that role's handbook, tools, selected schemas, `agency_briefing`, `query_supply`, and prior turns scoped to the current actor and lease. A reply is a JSON string containing `calls:[{tool,args}]` (0–6 in order), optional `describe:[toolName,...]` for next-round schemas, `note` and `stop`. Each write supplies its own exact revision and retry key. The batch stops on error, turnover or cutoff. Only ordinary in-world messages cross desks. Never add another desk's output to a prompt. Host DB round numbers are private, not assignment revisions.

For each round send the unmodified answer as the **string** `output` of a JSON envelope on stdin. Use the id printed by that prepare. The command example uses shell variables `ROUND`, `ANSWER`; `jq` only quotes the string. If the provider does not supply receipts, omit `usage` and report that limitation, not an invented zero. To exercise a lost response, replace `respond ROUND` with `interrupt ROUND` (no stdin), or submit the charged provider envelope with `interrupted:true`. Restart with `prepare`. After `turnover` prepare for the new holder of that role: the broker discards prior private context. Use the same key, revision and args for a lost simulator reply while still authorized. Do not replay under another identity.

```sh
jq -n --arg output "$ANSWER" '{model:"openai-codex/gpt-6.3-astra",inference:"default",output:$output}' | host smoke1 holdout 1 one solo respond "$ROUND"
# Repeat prepare/respond until closed, stop, interruption or shared limits.
host smoke1 holdout 1 team logistics prepare
# Same envelope piped to: host smoke1 holdout 1 team logistics respond "$ROUND"
host smoke1 holdout 1 team director prepare
# Same envelope piped to: host smoke1 holdout 1 team director respond "$ROUND"
# Continue alternating logistics/director, starting a fresh model call every round.
```

Keep the raw private `expedition_rounds` (inputs, actual reply, actor, grant, role, start/end ms and errors) and `expedition_exchanges` (SDK requests and delivered observations, decisions and errors) with the ledger. When available add e.g. `"usage":{"provider":"provider-version","receipt":"unique-invoice-line","input":1080,"cachedInput":180,"output":100,"reasoning":60,"total":1180,"usdMicros":7320}`. Input **includes** cached tokens, output includes reasoning, total includes both. Provider or independent billing evidence must cover all round activity, including interrupted answers, forks, retries and substitutions; include actual `retry`, `forks`, `assistance` (`none`, `human` or `external`) and retain invoices privately. `visibleEstimate:{tokenizer,input,output}` is optional and separate; it cannot establish total inference. Admission is based on full receipt evidence, not the visible text. Host attribution and isolation are attestations, not proofs from simulator replay.

Seal once per agency with each job's actual `ID`, final status and trace source. `complete` is a disposition, not a claim that objectives passed. Other statuses: `interrupted`, `interfaceFailure`, `simulatorFailure`, `exhausted`, `refusal`, `noAttempt`. Omitted receipts remain missing. Repeat for `team`; receipt acknowledgement never exposes results. To rehearse without pilots, leave the arms untouched and finish: those rows will be nonattempts, **not** release evidence.

```sh
study cost smoke1 holdout 1 one "$(jq -nc --arg id "$ID" '{id:$id,status:"complete",instrumentation:"sdk-rounds-1",source:"private SDK rounds; provider billing and total usage unavailable",assistance:"none",privileged:false}')"
study finish smoke1 > "$FARPOINT_DB.results.json"   # seals ALL worlds once, even failures
study report smoke1 holdout                         # same private snapshot
study diagnose "$ID" 0 solo alternative '[{"tool":"query_supply","args":{},"read":true},{"tool":"advance_to_decision","args":{"seconds":1}}]'
```

Diagnostic requests apply to a sealed, replay-verified assignment, never an unreleased holdout. Specify `ID REVISION ROLE LABEL JSON_ARRAY`. A scratch replay reconstructs the earlier evidence, physical state, lease, spends and revision. Read or write only as that holder. The stored summary records the modified decisions, observations, charges, effects and replay; the playable scratch state is rolled back. `admissible` means accepted under those constraints, not proven successful. Unsuccessful searches do not establish impossibility. No branch alters any scored result or independent count.

### Design and rules

`new STUDY PLAN_JSON` and `freeze STUDY PROTOCOL_JSON` accept the `plan` and `protocol` objects printed by `manifest`. Use at least two named distinct policies, model and inference versions, exact prompt, organization, memory and turnover settings. Choose `kind` = `solo` (one solo grant), `peers` (distinct specialists without director), `hierarchy` (director plus specialists), `memory` (`journal`), `automation` (automation-first instructions), or `rotating` (require actual turnover). Scoped memory follows one lease; journal mode uses the in-world record plus the most recent exchange. Predeclare role order and replacements. Idle and the pinned deterministic solo policy are added automatically. `brief|config STUDY SPLIT INDEX ARM ROLE` is for trusted troubleshooting only: bypassing the broker cannot yield complete metering. Charges cover all actors together; no per-desk allowance. Host wall time measures first prepare to final response including intervening delays. Stop before the next inference if the remaining shared allowance cannot cover it. A broker interruption can resume but unmetered or helped work cannot win. Never expose operator results to any participant.

Default smoke: one development Necessary Retreat, one difficulty calibration Successor, one fresh Broken Supply Chain held world. No tuning or exclusions, team minus one; 24 attempts, 12 rounds of ≤6 calls, 900 s, 500,000 total tokens and 100,000,000 micro-USD per agency. These are ceilings, not authority to spend. Per-family `repeats` and `developmentRepeats` are fixed; an optional explicit `roots` array (dev, calibration then holdout) is for descriptive reproduction only. `variants` may select `relief` for Necessary Retreat or `high` for False Economy; variants cannot cross splits. Use one study registry across related experiments. `freeze` demands a development rules win where idle fails, and locks the selected contrast, effect, hypothesis, assistance, screening, horizon, sample count and equal family weights before holdout access. All strategies see matched starting inventory, institutions, exogenous draws and calendar; purchases, wear and employment can then diverge. A separate authorized-action witness is feasibility evidence only. Contraction requires the executed protective alternative plus a certified all-source bound and leaves the original missed service visible.

The deterministic policy uses only assigned tool replies. It checks protective contraction first: add optimistic upper capacities over **every** certified opening source, excluding only individually unaffordable or untimely loads; submit evidence and execute relocation if even that sum falls short. Otherwise order life support first, then duty priority and deadline. Subtract age-weighted use and protected floors from free stock; compare runway to lead plus one day. Seek an approved in-window, affordable stocked corridor, preferring full coverage then earliest arrival and price. Target the outstanding quantity or two days beyond lead, limited to actual route capacity. Do not credit in-transit stock, duplicate healthy consignments or treat a held car as delivered. Raise a dependent work order to priority 100 if no shipment is chosen. Service a recently inspected unit at observed upper fatigue 0.55–<0.70 with an available worker, workshop and kit. Coast between service boundaries; no witness, private predictions, model, fixture script or operator commands in this controller.

### Interpretation

The endpoint is all mandatory gates at the contract horizon with complete metering, authorized assistance, assigned identity, budget and replay. Physical completion alone does not qualify. Every scheduled arm stays in the denominator; inspect scheduled/eligible counts, raw outcomes, gates, first misses, services, safety, costs, productivity, turnover, automation, recorded observations and replay separately. `measured` counts only known amounts and `totals:null` means incomplete, **not** zero. The independent unit is one generating root; related branches, grants, retries and agents are not samples. One preselected difference in success probabilities, averaged equally over fixed families; count discordance within each family. Use 4,096 paired whole-world bootstrap resamples within family; withhold percentile intervals for constant strata and flag n<15. The bounded 95% Hoeffding interval assumes independent roots. One final look, no extension. Planning uses the separate development discordance and its one-sided 80% Hoeffding upper bound, approximate two-sided 5%/80% power at the declared worthwhile effect. Selection and transfer across families can invalidate planning. Small, tied, underpowered, unmetered or smoke pilots cannot establish superiority or equivalence. Publish only consented aggregate outcomes and limitations, never the private DB, prompts, identities, billing or cross-arm traces.

## Independent pilot

**Historical integration smoke only (`5ca1856`).** Fresh, common, witnessed Broken Supply Chain root, one 90-day holdout after the separate development control and the freeze. No prior trajectory, operator assistance, external tools or shared transcripts. The deterministic policy beat idle in development. Both model arms used `openai-codex/gpt-6.3-astra` (default inference, fresh context per round). Receipts and observations survived role-restricted SDK restarts. The team alternated logistics and director; the individual acted as solo. The task was identical, with the same organization-wide caps: 24 charged interventions, 12 rounds, six calls per answer, 900 wall seconds, 500,000 tokens and 100,000,000 micro-USD. These are limits, not measured spend. No forks, substitutions, provider retry claims or interrupted rounds. All enrolled arms are retained. Operator host/analysis pin: `a79029aa672c93fcfe697827752f6f9064c9bd4c4e438da9d771ce85bce29dc5`, study 1, Node v24.24.0.

| Arm | Rounds | Recorded requests | Paid actions | Host wall s | Physical outcome | Eligibility | Replay |
|---|---|---|---|---|---|---|---|
| idle | 0 | 0 | 0 | 0 | failed | yes | matched |
| rules | 0 | 27 | 6 | 13.761 | success | yes | matched |
| one | 10 | 58 | 16 | 106.807 | success | missingMeter | matched |
| team | 10 | 67 | 13 | 127.541 | success | missingMeter | matched |

Provider tokens, reasoning usage, retries and dollar receipts were **unavailable**, not zero. Both physical model completions were therefore scored as ineligible, not wins. The idle agency failed both deliveries and certification. The rules control succeeded. One generating root, zero discordant model outcomes, intent-to-treat difference 0 and bounded interval [−1, +1]; a percentile interval is withheld. No powered result or ranking. Development supplied no eligible pilot pair for effect estimation. The planning sensitivity at 10 percentage points (approximately 705 independent worlds under the configured conservative assumptions) is not a power guarantee. Keep prompts, observations, host receipts, job IDs, roots and labels private; retain the sealed ledger for replay and diagnostics.
