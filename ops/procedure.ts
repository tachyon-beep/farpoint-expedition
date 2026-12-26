import { z } from 'zod'
import { instructionSchema, type Instruction } from './instruction.ts'
import type { Frame } from './sensors.ts'

const limits = { steps:64, tokens:32, registers:16, cycles:50_000, work:1_000_000, commands:16_384 }
const epsilon = 1e-7 // Clock resolution in seconds
const degrees = 180 / Math.PI

// Fixed arity throughout. Validation uses the same functions as execution;
// in particular, never call variable-arity Math.min/max on the entire stack.
const operators: Record<string,(x:number,y:number,z:number)=>number> = {
  '+':(x,y)=>x+y, '-':(x,y)=>x-y, '*':(x,y)=>x*y, '/':(x,y)=>x/y, '%':(x,y)=>x%y,
  min:(x,y)=>Math.min(x,y), max:(x,y)=>Math.max(x,y), clamp:(x,lo,hi)=>lo<=hi ? Math.max(lo,Math.min(x,hi)) : NaN,
  abs:x=>Math.abs(x), neg:x=>-x, sqrt:x=>Math.sqrt(x),
  sin:x=>Math.sin(x/degrees), cos:x=>Math.cos(x/degrees), atan2:(y,x)=>Math.atan2(y,x)*degrees,
  '<':(x,y)=>Number(x<y), '<=':(x,y)=>Number(x<=y), '==':(x,y)=>Number(x===y), '!=':(x,y)=>Number(x!==y),
  '>=':(x,y)=>Number(x>=y), '>':(x,y)=>Number(x>y),
  and:(x,y)=>Number(!!x && !!y), or:(x,y)=>Number(!!x || !!y), not:x=>Number(!x),
}
const operator = (s:string) => Object.hasOwn(operators,s) ? operators[s] : undefined
const token = z.union([
  z.number().min(-1e30).max(1e30), z.enum(Object.keys(operators)),
  z.string().regex(/^(?:[?@~]?[A-Za-z][A-Za-z0-9_.-]{0,47}|\$(?:time|elapsed|dt|[0-9]|1[0-5]))$/),
])
const expression = z.array(token).min(1).max(limits.tokens).refine(tokens => {
  let depth = 0
  for (const x of tokens) {
    depth += 1 - (typeof x==='string' ? operator(x)?.length ?? 0 : 0)
    if (depth < 1) return false
  }
  return depth === 1
}, 'Postfix expression must supply each operand and leave one number')
const index = z.int().min(0).max(limits.steps-1)
const seconds = z.number().min(.1).max(5e7)
const step = z.discriminatedUnion('op', [
  z.strictObject({op:z.literal('act'), action:instructionSchema}),
  z.strictObject({op:z.literal('drive'), channel:z.enum(['throttle','pitch','heading']), value:expression}),
  z.strictObject({op:z.literal('set'), register:z.int().min(0).max(limits.registers-1), value:expression}),
  z.strictObject({op:z.literal('branch'), when:expression, to:index}),
  z.strictObject({op:z.literal('jump'), to:index}),
  z.strictObject({op:z.literal('wait'), seconds}),
  z.strictObject({op:z.literal('until'), when:expression, timeout:seconds, onTimeout:index.optional()}),
  z.strictObject({op:z.literal('end')}),
  z.strictObject({op:z.literal('abort')}),
])
export const procedureSchema = z.strictObject({
  name:z.string().min(1).max(48).optional(), period:seconds.max(86400), timeout:seconds, recover:index.optional(),
  steps:z.array(step).min(1).max(limits.steps),
}).superRefine(({recover,steps},ctx) => {
  function target(n:number|undefined,path:(string|number)[]) {
    if (n!==undefined && n>=steps.length) ctx.addIssue({code:'custom', path, message:'No such step (zero-based)'})
  }
  target(recover,['recover'])
  steps.forEach((s,i)=>{
    if ('to' in s) target(s.to,['steps',i,'to'])
    if (s.op==='until') target(s.onTimeout,['steps',i,'onTimeout'])
  })
})
export type Procedure = z.infer<typeof procedureSchema>
type Step = Procedure['steps'][number]
type Channel = Extract<Step,{op:'drive'}>['channel']

/** All state between samples, including any pending until deadline, is JSON data. */
export interface Machine {
  program:Procedure; status:'running'|'complete'|'failed'; reason?:string; recovered?:string
  started:number; last:number; next:number; deadline?:number; pc:number; registers:number[]
  cycles:number; work:number; executed:number; feedbackAt?:number
}

export function install(program:Procedure, now:number):Machine {
  if (!Number.isFinite(now) || now<0 || now+.1===now) throw new Error('Invalid installation time')
  return {program:procedureSchema.parse(program),status:'running',started:now,last:now,next:now,
    pc:0,registers:Array(limits.registers).fill(0),cycles:0,work:0,executed:0}
}

export function nextCycle(m:Machine):number {
  return m.status==='running' ? Math.min(m.next,m.started+m.program.timeout) : Infinity
}

function control(channel:Channel, x:number):Instruction {
  switch (channel) {
    case 'throttle': return {op:'control',throttle:Math.min(1,Math.max(0,x))}
    case 'pitch': return {op:'control',pitch:Math.min(90,Math.max(-90,x))}
    case 'heading': return {op:'control',heading:Math.min(360,Math.max(0,x))}
  }
}

/** Admission must cover all paths, including recovery and automatic cutoff.
 * Drive requests authority over its entire channel, represented by full scale. */
export function instructions(program:Procedure):Instruction[] {
  const actions:Instruction[] = []
  for (const s of program.steps) {
    if (s.op==='act') actions.push(s.action)
    if (s.op==='drive') actions.push(control(s.channel,360))
  }
  actions.push({op:'cut'})
  return actions
}

class Fault extends Error {}

function operand(s:string,m:Machine,frame:Frame,dt:number):number {
  if (s[0]==='$') {
    if (s==='$time') return m.last
    if (s==='$elapsed') return m.last-m.started
    if (s==='$dt') return dt
    return m.registers[Number(s.slice(1))]
  }
  const prefix = s[0], key = prefix==='?' || prefix==='@' || prefix==='~' ? s.slice(1) : s
  const reading = Object.hasOwn(frame,key) ? frame[key] : undefined
  if (prefix==='?') return Number(Number.isFinite(reading?.value))
  if (!reading || reading.value===null) throw new Fault(`${key} unavailable`)
  if (prefix==='@') return m.last-reading.measuredAt
  if (prefix==='~') return reading.uncertainty
  return reading.value
}

type Dispatch = (action:Instruction, measuredAt?:number)=>void
const rejection = (error:unknown) => error instanceof Error ? error.message.slice(0,160) : 'command rejected'

// A rejected command is never retried. Cut first even on a recoverable fault;
// a rejected cutoff or an error in recovery always terminates the program.
function stop(m:Machine,act:Dispatch,reason:string,recover=false):void {
  delete m.deadline
  try {
    act({op:'cut'})
    m.executed++
  } catch (error) {
    recover = false
    reason += `; cutoff rejected: ${rejection(error)}`
  }
  if (recover && m.program.recover!==undefined && !m.recovered) {
    m.recovered = reason
    m.pc = m.program.recover
    return
  }
  m.status = 'failed'
  m.reason = reason
}

/** Run one due sample. The host supplies only the onboard frame and an
 * authorized synchronous dispatcher that throws on rejection. No catch-up
 * iterations on a late sample: never replay a maneuver against stale data. */
export function cycle(m:Machine,t:number,frame:Frame,act:Dispatch):void {
  if (m.status!=='running' || t+epsilon<nextCycle(m)) return
  const p = m.program
  if (!Number.isFinite(t) || t+epsilon>=m.started+p.timeout) return stop(m,act,'Procedure timeout')
  if (m.cycles>=limits.cycles) return stop(m,act,'Cycle limit')
  const dt = t-m.last
  m.last = t
  m.cycles++
  const stack:number[] = []
  // Each postfix expression has one result. Carry the newest flight sample
  // used to compute it, including via registers assigned in this cycle only.
  let measuredAt:number|undefined, samples:(number|undefined)[]|undefined
  function evaluate(tokens:(string|number)[]):number {
    measuredAt=undefined
    let n = 0
    for (const token of tokens) {
      let x:number
      if (typeof token==='number') x = token
      else {
        const fn = operator(token)
        if (fn) {
          n -= fn.length
          x = fn(stack[n],stack[n+1],stack[n+2])
        } else {
          x = operand(token,m,frame,dt)
          const stamp = token==='radar'||token==='vertical'||token==='altitude'||token==='surfaceSpeed'
            ? frame[token].measuredAt : samples && token[0]==='$' ? samples[Number(token.slice(1))] : undefined
          if (stamp!==undefined && (measuredAt===undefined || stamp>measuredAt)) measuredAt=stamp
        }
        if (!Number.isFinite(x)) throw new Fault(`Nonfinite result at ${token}`)
      }
      stack[n++] = x
    }
    return stack[0]
  }

  // Every path within one sample moves strictly forward except for one
  // possible recovery transfer. Back edges always yield to the scheduler.
  while (m.pc<p.steps.length) {
    const s = p.steps[m.pc]
    const cost = 1 + ('value' in s ? s.value.length : 'when' in s ? s.when.length : 0)
    if (m.work+cost>limits.work) return stop(m,act,'Work limit')
    m.work += cost
    let next = m.pc+1
    try {
      switch (s.op) {
        case 'act': case 'drive': {
          if (m.executed>=limits.commands) return stop(m,act,'Command limit')
          const a = s.op==='act' ? s.action : control(s.channel,evaluate(s.value))
          try { act(a,s.op==='drive' ? measuredAt : undefined) } catch (error) { throw new Fault(`${a.op}: ${rejection(error)}`) }
          m.executed++
          break
        }
        case 'set':
          m.registers[s.register] = evaluate(s.value)
          if (samples || measuredAt!==undefined) (samples??=[])[s.register]=measuredAt
          break
        case 'jump': next = s.to; break
        case 'branch': if (evaluate(s.when)) next = s.to; break
        case 'wait':
          m.pc++
          m.next = t+s.seconds
          return
        case 'until': {
          const deadline = m.deadline ?? t+s.timeout
          if (t>deadline+epsilon || !evaluate(s.when)) {
            if (t+epsilon<deadline) {
              m.deadline = deadline
              m.next = Math.min(deadline,t+p.period)
              return
            }
            if (s.onTimeout===undefined) throw new Fault('Condition timeout')
            next = s.onTimeout
          }
          delete m.deadline
          break
        }
        case 'end': m.status = 'complete'; return
        case 'abort': return stop(m,act,`Abort at step ${m.pc}`)
      }
    } catch (error) {
      if (!(error instanceof Fault)) throw error
      stop(m,act,`Step ${m.pc}: ${error.message}`,true)
      if (m.status==='running') continue
      return
    }
    const yieldSample = next<=m.pc
    m.pc = next
    if (yieldSample) {
      m.next = t+p.period
      return
    }
  }
  m.status = 'complete'
}

export const procedureGuide = {
  limits,
  program:'{name?, period (0.1..86400 s), timeout (0.1..5e7 s from install), recover?:step, steps:[...]} starts immediately. Zero-based steps. One frame per cycle; forward steps immediate, jumps to same/earlier step sleep period. Cost = steps + expression tokens.',
  steps:'{op:act,action:instruction} | {op:drive,channel:throttle|pitch|heading,value:expr} (clipped to channel limits) | {op:set,register:0..15,value:expr} | {op:branch,when:expr,to:step} | {op:jump,to:step} | {op:wait,seconds} | {op:until,when:expr,timeout:seconds,onTimeout?:step} (poll every period and at deadline) | {op:end} | {op:abort}',
  expr:'Postfix array e.g. ["vertical","neg",5,"<"]. Nonzero true. Number, sensor key, ?key=available 0/1, @key=age s, ~key=uncertainty, $0..$15 registers (initial 0), $time=T+, $elapsed since install, $dt since last cycle. Eager evaluation: branch before using unavailable data.',
  operators:'Binary + - * / % min max atan2(y,x) < <= == != >= > and or; unary abs neg sqrt sin cos not; clamp(x,low,high). Angles in degrees.',
  fault:'Missing data, invalid math, rejected command or unhandled until timeout: cut, then enter recover once if set. Explicit abort, budget, global timeout or second fault: cut and fail. End/fallthrough leaves controls set.',
  example:{period:1,timeout:65,steps:[{op:'until',when:['fuel',50,'<'],timeout:60,onTimeout:2},
    {op:'act',action:{op:'cut'}},{op:'end'}]} satisfies Procedure,
}
