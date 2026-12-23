export interface CityCenter {
  name: string;
  lat: number;
  lng: number;
  defaultAddress: string;
}

// Center coordinates for Twiggy's 6 cities (used for ETA math & eval users).
const CITY_CENTERS: Record<string, CityCenter> = {
  bengaluru: {
    name: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "MG Road, Bengaluru",
  },
  bangalore: {
    name: "Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    defaultAddress: "MG Road, Bengaluru",
  },
  mumbai: {
    name: "Mumbai",
    lat: 19.076,
    lng: 72.8777,
    defaultAddress: "Bandra West, Mumbai",
  },
  delhi: {
    name: "Delhi",
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "Connaught Place, Delhi",
  },
  "new delhi": {
    name: "Delhi",
    lat: 28.6139,
    lng: 77.209,
    defaultAddress: "Connaught Place, Delhi",
  },
  hyderabad: {
    name: "Hyderabad",
    lat: 17.385,
    lng: 78.4867,
    defaultAddress: "Banjara Hills, Hyderabad",
  },
  chennai: {
    name: "Chennai",
    lat: 13.0827,
    lng: 80.2707,
    defaultAddress: "T. Nagar, Chennai",
  },
  pune: {
    name: "Pune",
    lat: 18.5204,
    lng: 73.8567,
    defaultAddress: "Koregaon Park, Pune",
  },
};

export function resolveCityCenter(city: string): CityCenter | null {
  return CITY_CENTERS[city.trim().toLowerCase()] ?? null;
}

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
