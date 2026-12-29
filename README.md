# Crow

A daily web game. Two crows sit on two US cities: name a place as close as you can to the point halfway between them.

**Play: https://jacob-freedman.github.io/crow/**

## Run it

```
npm install
npm run dev        # local server
npm test           # unit tests
npm run test:e2e   # browser tests
```

Every day can be played at `/unlimited/`, which asks for the code in `src/config.ts` and saves nothing. Add `?day=5` to open a particular one.

Every push to `main` builds the game and publishes it. Scoring, timing and other numbers are in `src/config.ts`.

## Credits

- City names, places and populations: [GeoNames](https://www.geonames.org/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), filtered and checked against US Census Bureau place data.
- Map shapes: [us-atlas](https://github.com/topojson/us-atlas) and [world-atlas](https://github.com/topojson/world-atlas), from the US Census Bureau and Natural Earth.
