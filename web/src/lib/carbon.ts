/** Relatable equivalents for a CO2e amount. */

// US EPA: a typical passenger vehicle emits about 400 g CO2 per mile.
const CAR_G_PER_MILE = 400;
// A 10 W LED bulb for one hour, on the same grid mix the backend assumes (US average, 349.7 g/kWh).
const LED_HOUR_G = 0.01 * 349.7;

export const carbonEquivalents = (g: number) => ({
  carMiles: g / CAR_G_PER_MILE,
  ledHours: g / LED_HOUR_G,
});

export const MODEL_NOTE =
  "Operational estimate per job: runner vCPUs × 2.27 W (Azure average at 50% CPU) + memory × 0.392 W/GB, × PUE 1.16 × 349.7 gCO₂e/kWh (US grid). Sources: Cloud Carbon Footprint, Microsoft, EPA eGRID2023. Excludes hardware manufacturing.";
