"use client";

import { useEffect, useRef, useState } from "react";

type Point = { id: string; label: string; latitude?: number | null; longitude?: number | null; freshness?: string; assignedVehicleId?: string | null; status?: string };
type LocatedPoint = Point & { latitude: number; longitude: number };
declare global { interface Window { google?: any; } }

const mapsKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

export default function DispatchMap({ pickups, vehicles }: { pickups: Point[]; vehicles: Point[] }) {
  const host = useRef<HTMLDivElement>(null);
  const [mapLoaded, setMapLoaded] = useState(false);
  const [etas, setEtas] = useState<Record<string, string>>({});
  const points = [...pickups, ...vehicles].filter((point): point is LocatedPoint => !!point && typeof point.latitude === "number" && typeof point.longitude === "number");

  useEffect(() => {
    if (!mapsKey || window.google?.maps) { setMapLoaded(!!window.google?.maps); return; }
    const existing = document.querySelector<HTMLScriptElement>("script[data-ecp-google-maps]");
    if (existing) {
      existing.addEventListener("load", () => setMapLoaded(true), { once: true });
      return;
    }
    const script = document.createElement("script");
    script.dataset.ecpGoogleMaps = "true";
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(mapsKey)}&loading=async`;
    script.async = true;
    script.onload = () => setMapLoaded(true);
    document.head.appendChild(script);
  }, []);

  useEffect(() => {
    if (!mapLoaded || !window.google?.maps?.DistanceMatrixService) return;
    const pairs = pickups.flatMap((pickup) => {
      const candidates = pickup.assignedVehicleId
        ? vehicles.filter((candidate) => candidate.id === pickup.assignedVehicleId)
        : vehicles.filter((candidate) => candidate.status === "AVAILABLE");
      return candidates
        .filter((vehicle) => typeof vehicle.latitude === "number" && typeof vehicle.longitude === "number" && typeof pickup.latitude === "number" && typeof pickup.longitude === "number")
        .map((vehicle) => ({ pickup, vehicle }));
    }).slice(0, 25);
    if (!pairs.length) { setEtas({}); return; }
    const service = new window.google.maps.DistanceMatrixService();
    service.getDistanceMatrix({
      origins: pairs.map(({ vehicle }) => ({ lat: vehicle.latitude, lng: vehicle.longitude })),
      destinations: pairs.map(({ pickup }) => ({ lat: pickup.latitude, lng: pickup.longitude })),
      travelMode: "DRIVING",
      drivingOptions: { departureTime: new Date(), trafficModel: "bestguess" },
    }, (response: any, status: string) => {
      if (status !== "OK" || !response) return;
      const next: Record<string, string> = {};
      pairs.forEach(({ pickup }, index) => {
        const element = response.rows?.[index]?.elements?.[index];
        if (element?.status === "OK") next[`${pickup.id}:${pairs[index].vehicle.id}`] = element.duration_in_traffic?.text ?? element.duration?.text;
      });
      setEtas(next);
    });
  }, [mapLoaded, pickups.map((point) => `${point.id}:${point.latitude}:${point.longitude}:${point.assignedVehicleId}`).join("|"), vehicles.map((vehicle) => `${vehicle.id}:${vehicle.latitude}:${vehicle.longitude}`).join("|")]);

  useEffect(() => {
    if (!mapLoaded || !host.current || !window.google?.maps) return;
    const map = new window.google.maps.Map(host.current, {
      center: points[0] ? { lat: points[0].latitude, lng: points[0].longitude } : { lat: -26.2041, lng: 28.0473 },
      zoom: points.length ? 13 : 10,
      mapTypeControl: false,
      streetViewControl: false,
      fullscreenControl: true,
    });
    const bounds = new window.google.maps.LatLngBounds();
    points.forEach((point, index) => {
      const position = { lat: point.latitude, lng: point.longitude };
      bounds.extend(position);
      const eta = etas[`${point.id}:${point.assignedVehicleId ?? ""}`];
      new window.google.maps.Marker({ map, position, title: `${point.label}${eta ? ` · ETA estimate ${eta}` : ""}`, label: index < pickups.length ? "P" : "A" });
    });
    if (points.length > 1) map.fitBounds(bounds, 60);
  }, [mapLoaded, etas, pickups.map((point) => `${point.id}:${point.latitude}:${point.longitude}`).join("|"), vehicles.map((vehicle) => `${vehicle.id}:${vehicle.latitude}:${vehicle.longitude}`).join("|")]);

  const coordinates = points.length > 0 ? `${points[0].latitude},${points[0].longitude}` : "Johannesburg";
  const isStale = (point: LocatedPoint) => !point.freshness || Date.now() - new Date(point.freshness).getTime() > 120000;
  return (
    <section className="dispatchMapPanel" aria-label="Dispatch map">
      <div className="dispatchMapHeading"><div><span className="eyebrow">LIVE LOCATIONS</span><h3>Pickup and ambulance map</h3></div><span className="mapCount">{points.length} plotted</span></div>
      {mapsKey && mapLoaded ? <div className="dispatchMapCanvas" ref={host} /> : (
        <iframe className="dispatchMapCanvas" title="Pickup location map" src={`https://maps.google.com/maps?q=${encodeURIComponent(coordinates)}&z=13&output=embed`} loading="lazy" />
      )}
      <div className="mapLegend">
        <span><b className="mapDot pickupDot" />Pickup</span>
        <span><b className="mapDot ambulanceDot" />Ambulance GPS</span>
        {!mapsKey && <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(coordinates)}`} target="_blank" rel="noreferrer">Open map ↗</a>}
      </div>
      {points.length > 0 && <div className="mapFreshness">{points.map((point) => <span key={point.id} className={isStale(point) ? "stalePoint" : "freshPoint"}><b>{point.label}</b> · {point.freshness ? new Date(point.freshness).toLocaleTimeString() : "No update time"} · {isStale(point) ? "STALE" : "current"}</span>)}</div>}
      {Object.entries(etas).map(([pair, eta]) => { const [caseId, vehicleId] = pair.split(":"); const pickup = pickups.find((point) => point.id === caseId); const vehicle = vehicles.find((point) => point.id === vehicleId); return <p className="mapNote" key={pair}>{pickup?.label} · {vehicle?.label}: estimated drive {eta} · estimate only</p>; })}
      {points.length === 0 && <p className="mapNote">No active case or ambulance coordinates yet. Location markers appear as the crew sends GPS updates.</p>}
      {!mapsKey && <p className="mapNote">The pickup preview works without credentials. Add a Google Maps JavaScript API key to show every active case and ambulance together.</p>}
      {mapsKey && !mapLoaded && <p className="mapNote">Loading Google Maps…</p>}
    </section>
  );
}
