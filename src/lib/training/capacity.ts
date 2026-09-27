export type OfferingSeatSummary = {
  capacity: number;
  occupied: number;
  available: number;
};

export function offeringSeatSummary(capacity: number, occupied: number): OfferingSeatSummary {
  return {
    capacity,
    occupied,
    available: Math.max(0, capacity - occupied),
  };
}
