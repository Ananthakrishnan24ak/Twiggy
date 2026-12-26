import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from "@vis.gl/react-google-maps";
import {
  AlertTriangle,
  Bike,
  CheckCircle2,
  Home,
  Navigation,
  UtensilsCrossed,
} from "lucide-react";
import type { LatLngPoint, OrderRecord, TrafficLevel } from "../types";

const ATTRIBUTION_ID = "gmp_mcp_codeassist_v1_aistudio";

interface OrderDeliveryMapProps {
  order: OrderRecord;
  apiKeyAvailable: boolean;
  isDark?: boolean;
}

interface LiveRouteInfo {
  distanceKm: number;
  trafficEtaMinutes: number;
  staticEtaMinutes: number;
  liveDelayMinutes: number;
}

function toLatLngLiteral(point: unknown): LatLngPoint | null {
  if (!point || typeof point !== "object") return null;
  const candidate = point as {
    lat?: number | (() => number);
    lng?: number | (() => number);
  };
  const lat =
    typeof candidate.lat === "function" ? candidate.lat() : candidate.lat;
  const lng =
    typeof candidate.lng === "function" ? candidate.lng() : candidate.lng;
  if (typeof lat === "number" && typeof lng === "number") {
    return { lat, lng };
  }
  return null;
}

function interpolateAlongPath(
  path: LatLngPoint[],
  progress: number
): LatLngPoint | null {
  if (path.length === 0) return null;
  if (path.length === 1 || progress <= 0) return path[0];
  if (progress >= 1) return path[path.length - 1];

  let totalLength = 0;
  const segmentLengths: number[] = [];
  for (let i = 1; i < path.length; i += 1) {
    const dx = path[i].lng - path[i - 1].lng;
    const dy = path[i].lat - path[i - 1].lat;
    const len = Math.hypot(dx, dy);
    segmentLengths.push(len);
    totalLength += len;
  }

  if (totalLength === 0) return path[0];

  const target = totalLength * progress;
  let traversed = 0;
  for (let i = 0; i < segmentLengths.length; i += 1) {
    const segLen = segmentLengths[i];
    if (traversed + segLen >= target && segLen > 0) {
      const localT = (target - traversed) / segLen;
      return {
        lat: path[i].lat + (path[i + 1].lat - path[i].lat) * localT,
        lng: path[i].lng + (path[i + 1].lng - path[i].lng) * localT,
      };
    }
    traversed += segLen;
  }

  return path[path.length - 1];
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  const upper = msg.toUpperCase();
  return (
    upper.includes("RESOURCE_EXHAUSTED") ||
    upper.includes("OVER_QUERY_LIMIT") ||
    upper.includes("QUOTA") ||
    upper.includes("429")
  );
}

function strokeColorForTraffic(level: TrafficLevel): string {
  switch (level) {
    case "HEAVY":
      return "#B91C1C";
    case "MODERATE":
      return "#B45309";
    default:
      return "#C2410C";
  }
}

function TrafficOverlay({ enabled }: { enabled: boolean }) {
  const map = useMap();
  const mapsLib = useMapsLibrary("maps");
  const layerRef = useRef<google.maps.TrafficLayer | null>(null);

  useEffect(() => {
    if (!map || !mapsLib) return;
    if (!layerRef.current) {
      layerRef.current = new mapsLib.TrafficLayer();
    }
    layerRef.current.setMap(enabled ? map : null);

    return () => {
      layerRef.current?.setMap(null);
    };
  }, [map, mapsLib, enabled]);

  return null;
}

type ComputeRoutesPromise = ReturnType<
  typeof google.maps.routes.Route.computeRoutes
>;

interface RouteLayerProps {
  origin: LatLngPoint;
  destination: LatLngPoint;
  trafficLevel: TrafficLevel;
  onPathLoaded: (path: LatLngPoint[]) => void;
  onRouteInfo: (info: LiveRouteInfo | null) => void;
  onRouteError: (message: string | null) => void;
}

function DeliveryRouteLayer({
  origin,
  destination,
  trafficLevel,
  onPathLoaded,
  onRouteInfo,
  onRouteError,
}: RouteLayerProps) {
  const map = useMap();
  const routesLib = useMapsLibrary("routes");
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ComputeRoutesPromise;
  } | null>(null);
  const originRef = useRef(origin);
  const destRef = useRef(destination);
  const onPathLoadedRef = useRef(onPathLoaded);
  const onRouteInfoRef = useRef(onRouteInfo);
  const onRouteErrorRef = useRef(onRouteError);

  useEffect(() => {
    originRef.current = origin;
    destRef.current = destination;
    onPathLoadedRef.current = onPathLoaded;
    onRouteInfoRef.current = onRouteInfo;
    onRouteErrorRef.current = onRouteError;
  });

  const originKey = `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}`;
  const destKey = `${destination.lat.toFixed(5)},${destination.lng.toFixed(5)}`;

  // Re-color existing route polyline whenever the traffic status shifts without re-fetching.
  useEffect(() => {
    const color = strokeColorForTraffic(trafficLevel);
    polylinesRef.current.forEach((p) => {
      p.setOptions({ strokeColor: color });
    });
  }, [trafficLevel]);

  useEffect(() => {
    if (!map || !routesLib) return;

    const requestKey = `${originKey}->${destKey}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: ComputeRoutesPromise;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request: google.maps.routes.ComputeRoutesRequest = {
        origin: originRef.current,
        destination: destRef.current,
        travelMode: "DRIVING",
        routingPreference: routesLib.RoutingPreference.TRAFFIC_AWARE,
        fields: [
          "path",
          "viewport",
          "distanceMeters",
          "durationMillis",
          "staticDurationMillis",
        ],
      };

      activePromise = routesLib.Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onRouteErrorRef.current(null);

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        const primaryRoute = routes?.[0];
        if (!primaryRoute) {
          onRouteInfoRef.current(null);
          onRouteErrorRef.current("Showing direct path between pickup and drop-off.");
          const fallback = new google.maps.Polyline({
            path: [originRef.current, destRef.current],
            geodesic: true,
            strokeColor: strokeColorForTraffic(trafficLevel),
            strokeOpacity: 0.75,
            strokeWeight: 4,
            map,
          });
          polylinesRef.current = [fallback];
          onPathLoadedRef.current([originRef.current, destRef.current]);
          return;
        }

        const newPolylines = primaryRoute.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: strokeColorForTraffic(trafficLevel),
            strokeOpacity: 0.9,
            strokeWeight: 5,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport, 48);
        }

        const pathPoints = (primaryRoute.path ?? [])
          .map(toLatLngLiteral)
          .filter((pt): pt is LatLngPoint => pt !== null);

        if (pathPoints.length >= 2) {
          onPathLoadedRef.current(pathPoints);
        } else {
          onPathLoadedRef.current([originRef.current, destRef.current]);
        }

        const distanceKm = (primaryRoute.distanceMeters ?? 0) / 1000;
        const trafficEtaMinutes = Math.max(
          1,
          Math.round((primaryRoute.durationMillis ?? 0) / 60000)
        );
        const staticEtaMinutes = Math.max(
          1,
          Math.round((primaryRoute.staticDurationMillis ?? primaryRoute.durationMillis ?? 0) / 60000)
        );
        const liveDelayMinutes = Math.max(0, trafficEtaMinutes - staticEtaMinutes);

        onRouteInfoRef.current({
          distanceKm,
          trafficEtaMinutes,
          staticEtaMinutes,
          liveDelayMinutes,
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        // Latch failed key so we never auto-retry on quota or transient errors.
        lastFetchedKeyRef.current = requestKey;
        if (isQuotaError(err)) {
          window.dispatchEvent(new CustomEvent("gmp-quota-exceeded"));
        }
        onRouteInfoRef.current(null);
        onRouteErrorRef.current(
          "Route preview unavailable; showing direct line between restaurant and address."
        );

        const fallback = new google.maps.Polyline({
          path: [originRef.current, destRef.current],
          geodesic: true,
          strokeColor: strokeColorForTraffic(trafficLevel),
          strokeOpacity: 0.7,
          strokeWeight: 4,
          map,
        });
        polylinesRef.current = [fallback];
        onPathLoadedRef.current([originRef.current, destRef.current]);

        const bounds = new google.maps.LatLngBounds();
        bounds.extend(originRef.current);
        bounds.extend(destRef.current);
        map.fitBounds(bounds, 48);
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

export function OrderDeliveryMap({
  order,
  apiKeyAvailable,
  isDark = false,
}: OrderDeliveryMapProps) {
  const [showTraffic, setShowTraffic] = useState(true);
  const [routePath, setRoutePath] = useState<LatLngPoint[]>([]);
  const [routeInfo, setRouteInfo] = useState<LiveRouteInfo | null>(null);
  const [routeNote, setRouteNote] = useState<string | null>(null);

  const origin = order.restaurantLocation;
  const destination = order.deliveryLocation;
  const tracking = order.tracking;

  const effectiveTraffic: TrafficLevel = useMemo(() => {
    const simulated = tracking?.trafficLevel ?? "CLEAR";
    if (simulated === "HEAVY") return "HEAVY";
    if (routeInfo && routeInfo.liveDelayMinutes >= 8) return "HEAVY";
    if (simulated === "MODERATE") return "MODERATE";
    if (routeInfo && routeInfo.liveDelayMinutes >= 3) return "MODERATE";
    return "CLEAR";
  }, [tracking?.trafficLevel, routeInfo]);

  const riderPosition = useMemo<LatLngPoint | null>(() => {
    if (!origin || !destination) return null;
    if (order.status === "DELIVERED") return destination;
    if (
      order.status === "PLACED" ||
      order.status === "ACCEPTED" ||
      order.status === "PREPARING" ||
      order.status === "CANCELLED"
    ) {
      return origin;
    }

    const progress = tracking?.progress ?? 0;
    if (routePath.length >= 2) {
      return interpolateAlongPath(routePath, progress) ?? origin;
    }
    return tracking?.riderLocation ?? origin;
  }, [order.status, origin, destination, tracking?.progress, tracking?.riderLocation, routePath]);

  const defaultCenter = useMemo<LatLngPoint>(() => {
    if (origin && destination) {
      return {
        lat: (origin.lat + destination.lat) / 2,
        lng: (origin.lng + destination.lng) / 2,
      };
    }
    return { lat: 12.9716, lng: 77.5946 };
  }, [origin, destination]);

  if (!origin || !destination) {
    return (
      <div className="mt-4 rounded-lg border border-ink/10 bg-canvas px-4 py-3 text-xs text-muted">
        Location coordinates are not available for this order yet.
      </div>
    );
  }

  if (!apiKeyAvailable) {
    return (
      <div className="mt-4 rounded-lg border border-ink/10 bg-canvas px-4 py-3 text-xs text-muted">
        Live map is unavailable because{" "}
        <code className="font-mono text-ink">
          VITE_GOOGLE_MAPS_API_KEY
        </code>{" "}
        is not configured.
      </div>
    );
  }

  const isTrafficHeavy = effectiveTraffic === "HEAVY";
  const isTrafficModerate = effectiveTraffic === "MODERATE";
  const trafficSummary =
    tracking?.trafficLevel && tracking.trafficLevel !== "CLEAR"
      ? tracking.trafficMessage
      : routeInfo && routeInfo.liveDelayMinutes >= 3
        ? `Live road traffic is adding about +${routeInfo.liveDelayMinutes} min along this route.`
        : tracking?.trafficMessage ?? "Roads look clear along the delivery route.";

  return (
    <div className="mt-4 space-y-2.5 border-t border-ink/10 pt-4">
      {/* Explicit text + icon status strip (never color alone) */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs ${
          isTrafficHeavy
            ? "border-red-200 dark:border-red-800/70 bg-red-50 dark:bg-red-950/50 text-red-900 dark:text-red-100"
            : isTrafficModerate
              ? "border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/50 text-amber-900 dark:text-amber-100"
              : "border-ink/10 bg-canvas text-ink"
        }`}
      >
        <div className="flex items-start gap-2 min-w-0">
          {isTrafficHeavy || isTrafficModerate ? (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : order.status === "DELIVERED" ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#166534] dark:text-emerald-400" />
          ) : (
            <Navigation className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          )}
          <div className="min-w-0">
            <p className="font-medium leading-snug">
              {isTrafficHeavy
                ? "Heavy traffic delay"
                : isTrafficModerate
                  ? "Moderate traffic on route"
                  : tracking?.phaseLabel ?? "Live delivery route"}
              {routeInfo && routeInfo.liveDelayMinutes > 0 && (
                <span className="ml-1.5 font-mono font-semibold tabular-nums">
                  (+{routeInfo.liveDelayMinutes} min live)
                </span>
              )}
            </p>
            <p className="mt-0.5 opacity-85">{trafficSummary}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowTraffic((prev) => !prev)}
          className="rounded-md border border-ink/15 bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface-subtle transition-colors shrink-0"
        >
          Live traffic: {showTraffic ? "On" : "Off"}
        </button>
      </div>

      {/* Interactive Google Map with explicit height (CF2) */}
      <div className="h-64 sm:h-72 w-full overflow-hidden rounded-lg border border-ink/10 bg-surface-subtle">
        <GoogleMap
          mapId="DEMO_MAP_ID"
          colorScheme={isDark ? "DARK" : "LIGHT"}
          internalUsageAttributionIds={[ATTRIBUTION_ID]}
          defaultCenter={defaultCenter}
          defaultZoom={13}
          gestureHandling="cooperative"
          mapTypeControl={false}
          streetViewControl={false}
          fullscreenControl={true}
          className="h-full w-full"
        >
          <TrafficOverlay enabled={showTraffic} />

          <DeliveryRouteLayer
            origin={origin}
            destination={destination}
            trafficLevel={effectiveTraffic}
            onPathLoaded={setRoutePath}
            onRouteInfo={setRouteInfo}
            onRouteError={setRouteNote}
          />

          <AdvancedMarker position={origin} title={order.restaurantName}>
            <Pin
              background="#1A1A18"
              borderColor="#FFFFFF"
              glyphColor="#FFFFFF"
              scale={0.95}
            >
              <UtensilsCrossed className="h-3.5 w-3.5 text-white" />
            </Pin>
          </AdvancedMarker>

          <AdvancedMarker position={destination} title={order.deliveryAddress}>
            <Pin
              background="#166534"
              borderColor="#FFFFFF"
              glyphColor="#FFFFFF"
              scale={0.95}
            >
              <Home className="h-3.5 w-3.5 text-white" />
            </Pin>
          </AdvancedMarker>

          {riderPosition &&
            order.status !== "CANCELLED" &&
            order.status !== "DELIVERED" && (
              <AdvancedMarker
                position={riderPosition}
                title={
                  isTrafficHeavy
                    ? "Delivery partner (in heavy traffic)"
                    : isTrafficModerate
                      ? "Delivery partner (in moderate traffic)"
                      : "Delivery partner"
                }
                zIndex={30}
              >
                <div
                  className={`flex items-center gap-1 rounded-full border-2 border-white px-2.5 py-1 text-[11px] font-semibold text-white shadow-md ${
                    isTrafficHeavy
                      ? "bg-[#B91C1C]"
                      : isTrafficModerate
                        ? "bg-[#B45309]"
                        : "bg-[#C2410C]"
                  }`}
                >
                  <Bike className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isTrafficHeavy
                      ? "In traffic"
                      : isTrafficModerate
                        ? "Slow traffic"
                        : "Rider"}
                  </span>
                </div>
              </AdvancedMarker>
            )}
        </GoogleMap>
      </div>

      {/* Compact legend & telemetry summary */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-medium text-ink">Traffic overlay:</span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#16A34A]" />
            Fast
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#D97706]" />
            Moderate
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#DC2626]" />
            Heavy
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
          {routeInfo && (
            <span>
              {routeInfo.distanceKm.toFixed(1)} km · Road ETA{" "}
              {routeInfo.trafficEtaMinutes} min
            </span>
          )}
          {tracking && order.status === "OUT_FOR_DELIVERY" && (
            <span>{Math.round(tracking.progress * 100)}% of trip</span>
          )}
        </div>
      </div>

      {routeNote && (
        <p className="text-[11px] text-subtle">{routeNote}</p>
      )}
    </div>
  );
}
