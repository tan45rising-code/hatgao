"use client";

/**
 * The map on the address step. The customer drags the pin, or taps the map,
 * to show the courier exactly where to come.
 *
 * Tiles come from OpenFreeMap: free for commercial use, no key and no cookies,
 * but no uptime promise. If the map can't load, checkout still works from the
 * typed address.
 *
 * Load this with `next/dynamic` and `ssr: false`: the map library is large and
 * needs a real browser.
 */

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
/** Close enough to read house outlines and side streets. */
const START_ZOOM = 17;
/** --color-hg-red. The map library needs a literal colour. */
const PIN_COLOUR = "#c52d24";

export type Pin = { lat: number; lon: number };

export default function DeliveryMap({ start, onMove }: { start: Pin; onMove: (pin: Pin) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  // The map is built once; these keep it from holding a stale callback or restarting.
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const startRef = useRef(start);

  useEffect(() => {
    if (!container.current) return;
    const { lat, lon } = startRef.current;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: container.current,
        style: STYLE_URL,
        center: [lon, lat],
        zoom: START_ZOOM,
        maxZoom: 19,
        // One finger scrolls the checkout page; two fingers move the map.
        cooperativeGestures: true,
        dragRotate: false,
        pitchWithRotate: false,
        // The licence requires the credit. The compact version opens as a
        // two-line box over the map on a phone; the full one is a thin strip.
        attributionControl: { compact: false },
      });
    } catch {
      setFailed(true); // no WebGL
      return;
    }

    let styled = false;
    map.on("style.load", () => (styled = true));
    // A missing tile is harmless; a missing style means there's no map at all.
    map.on("error", () => {
      if (!styled) setFailed(true);
    });

    map.touchZoomRotate.disableRotation();
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const marker = new maplibregl.Marker({ draggable: true, color: PIN_COLOUR, scale: 1.2 })
      .setLngLat([lon, lat])
      .addTo(map);
    // Otherwise dragging the pin on a phone scrolls the page instead.
    marker.getElement().style.touchAction = "none";

    const report = () => {
      const position = marker.getLngLat();
      onMoveRef.current({ lat: position.lat, lon: position.lng });
    };
    marker.on("dragend", report);
    map.on("click", (event) => {
      marker.setLngLat(event.lngLat);
      report();
    });

    return () => map.remove();
  }, []);

  if (failed) {
    return (
      <p className="rounded-md bg-hg-brown/5 px-3 py-2 text-sm text-hg-brown">
        The map couldn&apos;t load. We&apos;ll use the address you typed.
      </p>
    );
  }

  return <div ref={container} className="h-72 w-full overflow-hidden rounded-xl border border-hg-brown/20" />;
}
