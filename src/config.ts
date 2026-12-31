/** Every tunable number in the game lives here. */
export const config = {
  /** Provisional until domain and trademark checks are done. */
  gameName: 'Crow',

  earthRadiusMiles: 3958.8,

  scoring: {
    /** Width of the accuracy curve across a route of referenceMiles, in miles. */
    perpWidth: 120,
    /** Width of the accuracy curve along a route of referenceMiles, in miles. */
    parWidth: 240,
    /** Both widths grow with the route: width * (miles / referenceMiles) ^ widthGrowth. */
    referenceMiles: 1_200,
    widthGrowth: 0.5,
    /** How fast accuracy falls: 1 / (1 + falloff * miss^2), with the miss measured in widths. Lower is kinder to bad guesses. */
    falloff: 0.7,
    /** Rarity is 0 at this population and above. */
    rarityZeroPopulation: 1_000_000,
    /** Rarity reaches 1 at rarityZeroPopulation / rarityRange (5,000). */
    rarityRange: 200,
    rarityBonus: 1,
    /** Matching a pair's best big city earns this, however hard the pair. It is the lowest eagle, and beating it earns more. */
    matchScore: 120,
    /** Guesses short of the best big city stay below this. */
    nearScore: 110,
    /** Within this many miles of the midpoint, both along the line and off it, is always an eagle. */
    sureEagleMiles: 50,
    /** On an easy pair, raw scores up to this are kept as they are. Higher ones are squeezed in below nearScore. */
    keepBelow: 90,
    /** A guess this close to either of the two cities keeps only this share of its score, so a suburb on the line is no shortcut. */
    tooClose: { miles: 40, keeps: 0.25 },
  },

  /** Seconds to guess, counted from when the crows land. The bar turns red for the last warnAt seconds. */
  timer: { seconds: 30, warnAt: 8 },

  /** The bar that fills on the results page, in milliseconds. perBird is added for every bird above the pigeon. */
  race: { delay: 350, base: 700, perBird: 380, hold: 350 },

  /** A small town that also scores well gets a celebration. */
  rareFind: { maxPopulation: 10_000, minScore: 85 },

  /**
   * Lowest score for each bird, in ascending order. dayMin is the lowest average for the day's bird: two eagles, two
   * blue jays and a cardinal always average at least 90, so that has to be enough for an eagle. cheer sets how lively its landing is; 0 is a slump.
   */
  levels: [
    { id: 'pigeon', name: 'Pigeon', min: 0, dayMin: 0, symbol: '⬜', cheer: 0 },
    { id: 'turkey', name: 'Turkey', min: 20, dayMin: 20, symbol: '🟫', cheer: 0.15 },
    { id: 'cardinal', name: 'Cardinal', min: 50, dayMin: 50, symbol: '🟥', cheer: 0.45 },
    { id: 'bluejay', name: 'Blue jay', min: 80, dayMin: 70, symbol: '🟦', cheer: 0.7 },
    { id: 'eagle', name: 'Eagle', min: 120, dayMin: 90, symbol: '🟨', cheer: 1 },
  ],

  cities: {
    minPopulation: 1_000,
    /** "Best city over 100,000" threshold. */
    bigCityPopulation: 100_000,
    endpointPopulation: 200_000,
    /** An endpoint must be at least this far from any larger city. */
    endpointSeparationMiles: 25,
  },

  /** How GeoNames records are checked against the US Census. */
  census: {
    /** A same-named Census place matches within baseMiles + areaFactor * sqrt(area in sq mi). */
    matchBaseMiles: 10,
    matchAreaFactor: 2,
    /** Use the Census figure when GeoNames differs by more than this ratio (2024 estimates). */
    estimateTolerance: 1.1,
    /** Looser for survey-based figures, which are noisy for small places. */
    surveyTolerance: 1.5,
    /** Nearby places with identical populations are flagged within this distance. */
    duplicateMiles: 30,
  },

  globe: {
    /** The crows flying in to mark the two cities, in milliseconds. */
    arrival: { delay: 350, flight: 1_500, stagger: 250 },
    /** Narrowest view of the close-up, in miles. */
    minCloseUpMiles: 220,
    /** Simplification of the US outline when seen whole. Larger is coarser. */
    farDetail: 0.0033,
    /** Zooming in on the two cities when the player goes to type. */
    gather: { ms: 750, slideMs: 350, minZoom: 0.8, maxZoom: 3 },
    /** How far the soft map may zoom to fit a short route, so the coast stays in sight. 1 shows the country. */
    maxRouteZoom: 1.9,
    /** How long the burst of color lasts when the bird lands, in milliseconds. */
    burst: 1_100,
    /**
     * The reveal, step by step, in milliseconds. The crows crouch, fly to the middle and meet. The view zooms in and stops, the path is traced to the guess, and the bird appears. After hold,
     * the view pulls back.
     */
    /** If the player has moved the map, how much longer it takes to glide back before the reveal. */
    settleMs: 450,
    /** The landed bird's flight to its square. The next round doesn't wait for it. */
    flyHomeMs: 850,
    reveal: { crouch: 280, fly: 1_300, meet: 300, zoom: 1_300, trace: 1_500, hold: 1_600, pullBack: 1_300 },
  },

  /** Counts plays at https://SITE.goatcounter.com, only from the real address. Nothing is counted while site is empty. */
  counter: { site: 'crow' as string, host: 'jacob-freedman.github.io' },

  /** Opens the testing page, /unlimited/. */
  unlimitedCode: 'test',

  puzzles: {
    /** Puzzle #1. Moving this also moves every saved round: see storage.ts. */
    firstDate: '2026-12-27',
    days: 377,
    seed: 20261228,
    minRouteMiles: 300,
    /** Range allowed for the best big-city score in each round. */
    rounds: [{ min: 100 }, { min: 90 }, { min: 90 }, { min: 55 }, { min: 55 }],
    /** At least one of rounds 4 and 5 must have a best big-city score below this. */
    hardBelow: 111,
    shortRouteMiles: 900,
    minShortRoutes: 2,
    /** Each day has exactly one route longer than this. */
    longRouteMiles: 1_500,
    pairGapDays: 365,
    bestCityGapDays: 14,
  },
} as const;

export type Level = (typeof config.levels)[number];
