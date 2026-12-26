import { z } from 'zod'
import { action } from '../sim/commands.ts'
import { berthSchema } from '../sim/berth.ts'
import { serviceSchema } from '../sim/plant.ts'

// Reuse the cockpit's validated physical commands, NOT its blocking clock,
// instant docking/downlink, forecasts, burns, guards or guidance algorithms.
const physical = new Set(['control','move','inspect','repair','drive','eva','prospect','mine','refine','rcs','feed','attitude',
  'power','trim','scan','deploy','target','refuel','trimProbe'])
const ordinary = action.options.filter(s => {
  const tag=s.shape.op
  return 'options' in tag ? tag.options.every(op=>physical.has(op)) : physical.has(tag.value)
})
export const instructionSchema = z.union([
  ...ordinary,
  z.strictObject({op:z.enum(['stage','chute','cut','sample'])}),
  z.strictObject({op:z.literal('recover')}),
  z.strictObject({op:z.enum(['safe','abort_work'])}),
  z.strictObject({op:z.literal('release'), id:z.string().max(40)}),
  z.strictObject({op:z.literal('pump'), id:z.string().max(40), resource:z.enum(['oxygen','water']), kg:z.number().positive(), take:z.boolean().optional()}),
  z.strictObject({op:z.literal('calibrate'), instrument:z.string().min(1).max(40)}),
  z.strictObject({op:z.literal('track'), seconds:z.number().min(1).max(3600)}),
  z.strictObject({op:z.literal('sampling'), seconds:z.number().min(.1).max(3600)}),
  z.strictObject({op:z.literal('ion'), watts:z.number().min(0).max(1000)}),
  serviceSchema, berthSchema,
])
export type Instruction = z.infer<typeof instructionSchema>
