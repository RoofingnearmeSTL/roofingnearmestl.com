// The weekly tip bank. Plain maintenance advice only: no prices, offers, claims, phone numbers or links (the content lint
// checks every tip in tests/social.test.mjs). `state` MO tips may talk about roofs; METRO tips are exterior only and safe
// for any audience. Add tips freely; keep them true and general.
export type Tip = { id: string; state: 'MO' | 'METRO'; text: string }

export const TIPS: readonly Tip[] = [
  { id: 'gutters-fall', state: 'METRO', text: 'Weekly tip: after the leaves come down, clear your gutters and check that the downspouts empty well away from the foundation. Water that pools by the house finds its way into places you do not want it.' },
  { id: 'siding-wash', state: 'METRO', text: 'Weekly tip: once a year, rinse your siding with a garden hose and a soft brush. It is also the best time to look for cracks, loose panels and gaps around windows.' },
  { id: 'fascia-paint', state: 'METRO', text: 'Weekly tip: look along the fascia boards for peeling paint or soft spots. Wood that stays wet is wood that rots, and catching it early keeps a small repair small.' },
  { id: 'soffit-vents', state: 'METRO', text: 'Weekly tip: check that your soffit vents are not blocked by insulation, paint or debris. Your attic needs air coming in at the bottom to let moisture out at the top.' },
  { id: 'downspout-ext', state: 'METRO', text: 'Weekly tip: a downspout extension is one of the cheapest ways to protect a foundation. Make sure yours carries water several feet from the house.' },
  { id: 'storm-walk', state: 'METRO', text: 'Weekly tip: after a hard storm, walk around your home and look at the gutters, siding and trim. Take photos of anything that looks new. Photos with dates help if you need them later.' },
  { id: 'window-seals', state: 'METRO', text: 'Weekly tip: run your hand along the caulk and trim around your windows. If it is cracked or pulling away, water can get behind the siding.' },
  { id: 'attic-look', state: 'MO', text: 'Missouri weekly tip: on a dry day, look at your attic ceiling with a flashlight. Dark stains, damp insulation or daylight where it does not belong are worth a closer look.' },
  { id: 'roof-binoculars', state: 'MO', text: 'Missouri weekly tip: you can learn a lot from the ground with a pair of binoculars. Look for missing, curled or cracked shingles and for granules collecting in the gutters. Stay off the roof.' },
  { id: 'roof-flashing', state: 'MO', text: 'Missouri weekly tip: flashing around chimneys, vents and walls is where many leaks start. If you see rust, gaps or lifted metal from the ground, have it looked at.' },
  { id: 'roof-photos', state: 'MO', text: 'Missouri weekly tip: after a hailstorm, take dated photos of your gutters, downspouts and any dents on soft metal. They show what the storm did, even before anyone gets on the roof.' },
]

/** ISO date (YYYY-MM-DD, UTC) of the Monday of the week that contains `d`. */
export function weekStart(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
  x.setUTCDate(x.getUTCDate() - ((x.getUTCDay() + 6) % 7))
  return x.toISOString().slice(0, 10)
}

/** The tip for the week of `d`: a fixed rotation by week number, so reruns pick the same one. */
export function tipForWeek(d: Date, tips: readonly Tip[] = TIPS): Tip {
  const week = Math.floor(Date.parse(`${weekStart(d)}T00:00:00Z`) / (7 * 86_400_000))
  return tips[((week % tips.length) + tips.length) % tips.length]
}
