/**
 * Offline GIS map (FR-005). Tiles come from /tiles/{z}/{x}/{y}.png served by this
 * server (public/tiles); without tiles the map still shows all vector data on a
 * plain background. Supports polygon, line and point drawing, distance measuring, GeoJSON display
 * and feature selection (click a feature to get its properties).
 * Loaded only in the browser (Leaflet needs window).
 */
import { Box, Button, ButtonGroup, Chip, Stack } from '@mui/material';
import L from 'leaflet';
import type { LatLngExpression, LatLngTuple } from 'leaflet';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CircleMarker, GeoJSON, ImageOverlay, LayersControl, MapContainer, Polygon, Polyline, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';

/** Clicked feature: the overlay it came from and the GeoJSON feature (properties included). */
export interface MapSelection { source: MapFeature; feature: any; latlng: [number, number] }

export interface MapFeature { id: string | number; name: string; geometry: any; color?: string; /** shown permanently at the centre (e.g. field code, crop, area) */ label?: string }
/** Raster overlay: PNG served by the API, already resampled for Web Mercator display. */
export interface MapRaster { id: number; name: string; url: string; bounds: { west: number; south: number; east: number; north: number }; opacity?: number; visible?: boolean }

type Mode = 'none' | 'polygon' | 'line' | 'point' | 'measure';

function haversine(a: LatLngTuple, b: LatLngTuple) {
  const R = 6371008.8, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Zoom to all vector data, so a boundary that does not sit on the farm's reference point is fully in view.
 * Pages load their layers one request at a time, so this refits as layers arrive, but only until the user
 * first clicks, scrolls or touches the map: after that the view is theirs and is never moved for them.
 */
function FitToFeatures({ features }: { features: MapFeature[] }) {
  const map = useMap();
  const touched = useRef(false);
  useEffect(() => {
    const c = map.getContainer();
    const events = ['mousedown', 'wheel', 'touchstart', 'keydown'];
    const mark = () => { touched.current = true; };
    events.forEach((ev) => c.addEventListener(ev, mark, { passive: true }));
    return () => events.forEach((ev) => c.removeEventListener(ev, mark));
  }, [map]);
  const key = features.map((f) => f.id).join('|');
  useEffect(() => {
    if (touched.current || !features.length) return;
    try {
      const bounds = L.geoJSON(features.map((f) => f.geometry) as any).getBounds();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [24, 24], maxZoom: 19, animate: false }); // an animated zoom would make Leaflet drop the next fit
    } catch (e) { /* malformed geometry: keep the current view */ }
  }, [key, map]); // eslint-disable-line react-hooks/exhaustive-deps
  return null;
}

function ClickCapture({ onClick }: { onClick: (p: LatLngTuple) => void }) {
  useMapEvents({ click: (e) => onClick([e.latlng.lat, e.latlng.lng]) });
  return null;
}

export default function MapEditor({ center, zoom = 16, features = [], rasters = [], onPolygon, onLine, onPoint, onSelect, selectedKey, height = 480 }: {
  center: LatLngExpression; zoom?: number; features?: MapFeature[]; rasters?: MapRaster[]; onPolygon?: (ring: [number, number][]) => void;
  onLine?: (coords: [number, number][]) => void; onPoint?: (p: [number, number]) => void; onSelect?: (s: MapSelection | null) => void;
  /** `${source.id}:${feature.id}` of the selected feature, highlighted */ selectedKey?: string | null; height?: number;
}) {
  const [mode, setMode] = useState<Mode>('none');
  const [pts, setPts] = useState<LatLngTuple[]>([]);
  const measure = useMemo(() => pts.slice(1).reduce((s, p, i) => s + haversine(pts[i], p), 0), [pts]);

  const start = (m: Mode) => { setMode(m); setPts([]); };
  const finish = () => {
    if (mode === 'polygon' && pts.length >= 3 && onPolygon) {
      const ring = pts.map(([lat, lng]) => [lng, lat] as [number, number]);
      onPolygon([...ring, ring[0]]); // GeoJSON order [lng, lat], closed ring
    }
    if (mode === 'line' && pts.length >= 2 && onLine) onLine(pts.map(([lat, lng]) => [lng, lat] as [number, number]));
    setMode('none');
    setPts([]);
  };

  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <ButtonGroup size="small">
          {onPolygon && <Button variant={mode === 'polygon' ? 'contained' : 'outlined'} onClick={() => start('polygon')}>Draw boundary</Button>}
          {onLine && <Button variant={mode === 'line' ? 'contained' : 'outlined'} onClick={() => start('line')}>Draw line</Button>}
          {onPoint && <Button variant={mode === 'point' ? 'contained' : 'outlined'} onClick={() => start('point')}>Place point</Button>}
          <Button variant={mode === 'measure' ? 'contained' : 'outlined'} onClick={() => start('measure')}>Measure distance</Button>
        </ButtonGroup>
        {mode !== 'none' && <>
          {mode !== 'point' && <Button size="small" onClick={() => setPts(pts.slice(0, -1))} disabled={!pts.length}>Undo point</Button>}
          <Button size="small" variant="contained" color="secondary" onClick={finish}>{mode === 'polygon' ? `Finish polygon (${pts.length} pts)` : mode === 'line' ? `Finish line (${pts.length} pts)` : mode === 'point' ? 'Cancel' : 'Done'}</Button>
          <Chip size="small" label={mode === 'polygon' || mode === 'line' ? `Click on the map to add vertices${mode === 'line' && pts.length > 1 ? ` · ${measure.toFixed(1)} m` : ''}` : mode === 'point' ? 'Click on the map to place the point'
            : `Distance: ${measure >= 1000 ? (measure / 1000).toFixed(3) + ' km' : measure.toFixed(1) + ' m'}`} />
        </>}
      </Stack>
      <Box sx={{ height, borderRadius: 1, overflow: 'hidden', border: '1px solid', borderColor: 'divider', bgcolor: '#e8efe4' }}>
        <MapContainer center={center} zoom={zoom} maxZoom={22} zoomSnap={0.25} style={{ height: '100%', width: '100%' }}>
          <LayersControl position="topright">
            <LayersControl.BaseLayer checked name="Local tiles">
              <TileLayer url="/tiles/{z}/{x}/{y}.png" maxNativeZoom={19} maxZoom={22} errorTileUrl="data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==" attribution="Local tiles" />
            </LayersControl.BaseLayer>
            {rasters.map((r) => (
              <LayersControl.Overlay checked={r.visible !== false} name={`${r.name} (raster)`} key={`r${r.id}`}>
                <ImageOverlay url={r.url} bounds={[[r.bounds.south, r.bounds.west], [r.bounds.north, r.bounds.east]]} opacity={r.opacity != null ? r.opacity : 0.75} />
              </LayersControl.Overlay>
            ))}
            {features.map((f) => (
              <LayersControl.Overlay checked name={f.name} key={String(f.id)}>
                <GeoJSON key={`${f.id}-${selectedKey || ''}`} data={f.geometry}
                  style={(ft: any) => {
                    const sel = selectedKey && ft && selectedKey === `${f.id}:${ft.id != null ? ft.id : ''}`;
                    return { color: sel ? '#FFC107' : f.color || '#2E7D32', weight: sel ? 4 : 2, fillOpacity: sel ? 0.4 : 0.25 };
                  }}
                  pointToLayer={(_ft: any, latlng: any) => L.circleMarker(latlng, { radius: 6 })}
                  eventHandlers={onSelect ? { click: (e: any) => {
                    if (mode !== 'none') return;
                    L.DomEvent.stopPropagation(e);
                    const ft = e.layer && e.layer.feature ? e.layer.feature : { type: 'Feature', id: '', properties: {}, geometry: f.geometry };
                    onSelect({ source: f, feature: ft, latlng: [e.latlng.lat, e.latlng.lng] });
                  } } : undefined}>
                  {f.label ? <Tooltip permanent direction="center" className="clis-map-label">{f.label}</Tooltip> : <Tooltip sticky>{f.name}</Tooltip>}
                </GeoJSON>
              </LayersControl.Overlay>
            ))}
          </LayersControl>
          <FitToFeatures features={features} />
          {mode !== 'none' && <ClickCapture onClick={(p) => {
            if (mode === 'point') { if (onPoint) onPoint([p[1], p[0]]); setMode('none'); return; }
            setPts((x) => [...x, p]);
          }} />}
          {mode === 'none' && onSelect && <ClickCapture onClick={() => onSelect(null)} />}
          {mode === 'polygon' && pts.length >= 2 && <Polygon positions={pts} pathOptions={{ color: '#E65100', dashArray: '4' }} />}
          {mode === 'line' && pts.length >= 2 && <Polyline positions={pts} pathOptions={{ color: '#E65100', dashArray: '4' }} />}
          {mode === 'measure' && pts.length >= 2 && <Polyline positions={pts} pathOptions={{ color: '#1565C0' }} />}
          {pts.map((p, i) => <CircleMarker key={i} center={p} radius={4} pathOptions={{ color: '#E65100' }} />)}
        </MapContainer>
      </Box>
    </Box>
  );
}
