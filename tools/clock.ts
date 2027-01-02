// NOW=2027-02-15 bun --preload ./tools/clock.ts tools/demo.ts ./data-x: runs a script as if it were that day, ten in the morning.
// NOW=2026-12-31T23:10Z is the first minutes of the new year in Germany, while a server set to UTC still has the old one.
const day = process.env.NOW
if (!day || !/^\d{4}-\d\d-\d\d(T\d\d:\d\dZ)?$/.test(day)) throw new Error('NOW=JJJJ-MM-TT fehlt.')
const Real = Date
const realNow = Real.now.bind(Real)
const shift = new Real(day.includes('T') ? day : `${day}T09:00:00Z`).getTime() - realNow()
// A test that sets its own clock keeps it.
const own = (t: number) => Math.abs(t - performance.timeOrigin - performance.now()) > 60_000
Real.now = () => (own(realNow()) ? realNow() : realNow() + shift)

globalThis.Date = new Proxy(Real, {
  construct: (target, args, self) => Reflect.construct(target, args.length ? args : [target.now()], self) as Date,
  apply: (target) => new Real(target.now()).toString(),
})
export {}
