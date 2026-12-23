const EARTH_RADIUS_KM = 6371;
const PICKUP_BUFFER_MINUTES = 3;
const MINUTES_PER_KM = 3; // ~20 km/h typical Indian city traffic

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

// Haversine formula: shortest distance between two GPS points on Earth (in km).
export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

export function travelMinutesFromDistance(distanceKm: number): number {
  return PICKUP_BUFFER_MINUTES + Math.ceil(distanceKm * MINUTES_PER_KM);
}

// Brief requirement: ETA = dish prep_minutes + distance-based travel time.
export function computeEtaMinutes(
  prepMinutes: number,
  distanceKm: number
): number {
  return prepMinutes + travelMinutesFromDistance(distanceKm);
}
