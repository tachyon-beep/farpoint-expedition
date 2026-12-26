import type { Vec } from './types.ts'

export const DEG = Math.PI / 180
export const G0 = 9.80665
export const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))
export const add = (a: Vec, b: Vec): Vec => [a[0]+b[0], a[1]+b[1], a[2]+b[2]]
export const sub = (a: Vec, b: Vec): Vec => [a[0]-b[0], a[1]-b[1], a[2]-b[2]]
export const scale = (a: Vec, n: number): Vec => [a[0]*n, a[1]*n, a[2]*n]
export const dot = (a: Vec, b: Vec) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2]
export const norm = (v: Vec) => Math.sqrt(dot(v, v))
export const unit = (v: Vec): Vec => {
  const n = norm(v)
  return n ? scale(v, 1/n) : [0, 0, 0]
}
export const cross = (a: Vec, b: Vec): Vec => [
  a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0],
]
