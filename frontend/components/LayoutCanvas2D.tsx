/**
 * Interactive 2D layout designer canvas (FR-006). Units are metres; y points north.
 * The geometry (rows, plant positions, validation) comes from shared/layout.ts,
 * the same module the API and the 3D view use.
 */
import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { generatePlantRows, LayoutDocument, LayoutObject, LayoutObjectType } from '../../shared/layout';

export type Tool = 'select' | 'measure' | 'boundary' | `add:${LayoutObjectType}`;

export const TYPE_STYLE: Record<string, { fill: string; label: string; w: number; l: number; h: number }> = {
  bed: { fill: '#8BC34A', label: 'Crop bed', w: 1.2, l: 10, h: 0.3 },
  path: { fill: '#D7CCC8', label: 'Path', w: 0.6, l: 10, h: 0.02 },
  road: { fill: '#9E9E9E', label: 'Road', w: 4, l: 30, h: 0.05 },
  building: { fill: '#8D6E63', label: 'Building', w: 8, l: 12, h: 4 },
  greenhouse: { fill: '#B3E5FC', label: 'Greenhouse', w: 9.6, l: 30, h: 4.5 },
  tree_row: { fill: '#2E7D32', label: 'Tree row', w: 2, l: 30, h: 3 },
  tree: { fill: '#1B5E20', label: 'Tree', w: 3, l: 3, h: 4 },
  water_tank: { fill: '#1E88E5', label: 'Water tank', w: 4, l: 4, h: 3 },
  pipe: { fill: '#0D47A1', label: 'Pipe', w: 0.1, l: 20, h: 0.05 },
  pump: { fill: '#0D47A1', label: 'Pump', w: 1, l: 1, h: 1 },
  hydro_channel: { fill: '#4DD0E1', label: 'Hydro channel', w: 0.1, l: 6, h: 0.9 },
  rack: { fill: '#90A4AE', label: 'Rack', w: 0.6, l: 2.4, h: 2.5 },
};

interface Props {
  doc: LayoutDocument;
  selected: string | null;
  tool: Tool;
  snap: boolean;
  cropColors: Record<string, string>;
  issuesFor: Set<string>;
  onSelect: (id: string | null) => void;
  onChange: (doc: LayoutDocument, commit: boolean) => void;
  onAdd: (o: LayoutObject) => void;
  showPlants: boolean;
  /** object types hidden from view (layer visibility) */
  hiddenTypes?: Set<string>;
  /** boundary tool: called with the closed ring in field metres */
  onBoundary?: (ring: [number, number][]) => void;
}

const LayoutCanvas2D = forwardRef<SVGSVGElement, Props>(function LayoutCanvas2D(p, ref) {
  const { doc } = p;
  const W = doc.field.width, L = doc.field.length;
  const grid = doc.grid || 1;
  const pad = Math.max(W, L) * 0.05;
  const [view, setView] = useState({ x: -pad, y: -pad, w: W + 2 * pad, h: L + 2 * pad });
  const [drag, setDrag] = useState<null | { id: string; dx: number; dy: number; moved: boolean } | { pan: true; sx: number; sy: number; vx: number; vy: number }>(null);
  const [measure, setMeasure] = useState<[number, number][]>([]);
  const [hover, setHover] = useState<[number, number] | null>(null);
  const [ring, setRing] = useState<[number, number][]>([]);
  const svgRef = useRef<SVGSVGElement | null>(null);
  useEffect(() => { if (p.tool !== 'boundary') setRing([]); }, [p.tool]);

  const setRefs = (el: SVGSVGElement | null) => {
    svgRef.current = el;
    if (typeof ref === 'function') ref(el); else if (ref) (ref as any).current = el;
  };

  /** Screen -> field metres (y up). */
  const toField = (e: React.PointerEvent | React.WheelEvent): [number, number] => {
    const svg = svgRef.current!;
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const m = svg.getScreenCTM();
    const v = m ? pt.matrixTransform(m.inverse()) : pt;
    return [v.x, L - v.y];
  };
  const snapV = (v: number) => (p.snap ? Math.round(v / grid) * grid : Math.round(v * 1000) / 1000);

  const plantRows = useMemo(() => {
    if (!p.showPlants) return [];
    let budget = 15000;
    const out: { id: string; rows: ReturnType<typeof generatePlantRows> }[] = [];
    for (const o of doc.objects) {
      if (o.type !== 'bed' && o.type !== 'hydro_channel' && o.type !== 'tree_row') continue;
      const rows = generatePlantRows(o.type === 'tree_row' ? { ...o, row_spacing: o.row_spacing || o.w, plant_spacing: o.plant_spacing || 4 } : o);
      const n = rows.reduce((s, r) => s + r.plants.length, 0);
      if (n > budget) { out.push({ id: o.id, rows: rows.map((r) => ({ ...r, plants: [] })) }); continue; }
      budget -= n;
      out.push({ id: o.id, rows });
    }
    return out;
  }, [doc.objects, p.showPlants]);

  const onPointerDown = (e: React.PointerEvent, obj?: LayoutObject) => {
    const [fx, fy] = toField(e);
    if (p.tool === 'measure') {
      setMeasure((m) => (m.length >= 2 ? [[fx, fy]] : [...m, [fx, fy]]));
      return;
    }
    if (p.tool === 'boundary') {
      const pt: [number, number] = [snapV(fx), snapV(fy)];
      // clicking the first vertex again (or double-clicking the last) closes the ring
      const near = (a: [number, number]) => Math.hypot(a[0] - pt[0], a[1] - pt[1]) < view.w / 60;
      if (ring.length >= 3 && (near(ring[0]) || near(ring[ring.length - 1]))) {
        if (p.onBoundary) p.onBoundary([...ring, ring[0]]);
        setRing([]);
      } else setRing([...ring, pt]);
      return;
    }
    if (p.tool.startsWith('add:')) {
      const type = p.tool.slice(4) as LayoutObjectType;
      const st = TYPE_STYLE[type];
      p.onAdd({ id: `${type}-${Date.now().toString(36)}`, type, x: snapV(fx - st.w / 2), y: snapV(fy - st.l / 2), w: st.w, l: st.l, height: st.h,
        label: `${st.label}`, ...(type === 'bed' ? { row_spacing: 0.3, plant_spacing: 0.3 } : {}), ...(type === 'tree_row' ? { row_spacing: 2, plant_spacing: 4 } : {}) });
      return;
    }
    (e.target as Element).setPointerCapture(e.pointerId);
    if (obj) {
      p.onSelect(obj.id);
      setDrag({ id: obj.id, dx: fx - obj.x, dy: fy - obj.y, moved: false });
    } else {
      p.onSelect(null);
      setDrag({ pan: true, sx: e.clientX, sy: e.clientY, vx: view.x, vy: view.y });
    }
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const [fx, fy] = toField(e);
    setHover([fx, fy]);
    if (!drag) return;
    if ('pan' in drag) {
      const svg = svgRef.current!;
      const scale = view.w / svg.clientWidth;
      setView({ ...view, x: drag.vx - (e.clientX - drag.sx) * scale, y: drag.vy - (e.clientY - drag.sy) * scale });
      return;
    }
    const objects = doc.objects.map((o) => (o.id === drag.id ? { ...o, x: snapV(fx - drag.dx), y: snapV(fy - drag.dy) } : o));
    if (!drag.moved) setDrag({ ...drag, moved: true });
    p.onChange({ ...doc, objects }, false);
  };

  const onPointerUp = () => {
    if (drag && !('pan' in drag) && drag.moved) p.onChange(doc, true); // commit one history entry per drag
    setDrag(null);
  };

  const onWheel = (e: React.WheelEvent) => {
    const [fx, fy] = toField(e);
    const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
    const w = Math.min(Math.max(view.w * k, 1), (W + 2 * pad) * 4);
    const h = (w / view.w) * view.h;
    const sy = L - fy; // svg y
    setView({ x: fx - ((fx - view.x) * w) / view.w, y: sy - ((sy - view.y) * h) / view.h, w, h });
  };

  const gridLines = [];
  const step = grid * Math.max(1, Math.ceil(view.w / grid / 120)); // keep at most ~120 lines
  for (let x = 0; x <= W + 1e-9; x += step) gridLines.push(<line key={`gx${x}`} x1={x} y1={0} x2={x} y2={L} />);
  for (let y = 0; y <= L + 1e-9; y += step) gridLines.push(<line key={`gy${y}`} x1={0} y1={y} x2={W} y2={y} />);
  const sw = view.w / 800; // stroke width ≈ 1 screen pixel
  const mDist = measure.length === 2 ? Math.hypot(measure[1][0] - measure[0][0], measure[1][1] - measure[0][1]) : null;

  return (
    <svg ref={setRefs} xmlns="http://www.w3.org/2000/svg" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
      style={{ width: '100%', height: '100%', background: '#fafafa', touchAction: 'none', cursor: p.tool === 'select' ? (drag ? 'grabbing' : 'default') : 'crosshair', userSelect: 'none' }}
      onPointerDown={(e) => onPointerDown(e)} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onWheel={onWheel}>
      <g transform={`translate(0 ${L}) scale(1 -1)`}>
        <rect x={0} y={0} width={W} height={L} fill="#F1F8E9" stroke="#33691E" strokeWidth={sw * 2} />
        {doc.field.boundary && <polygon points={doc.field.boundary.map((q) => q.join(',')).join(' ')} fill="none" stroke="#6D4C41" strokeWidth={sw * 2} strokeDasharray={`${sw * 6}`} />}
        <g stroke="#C5E1A5" strokeWidth={sw}>{gridLines}</g>
        {doc.objects.filter((o) => !p.hiddenTypes || !p.hiddenTypes.has(o.type)).map((o) => {
          const st = TYPE_STYLE[o.type] || TYPE_STYLE.bed;
          const fill = o.color || (o.crop_code && p.cropColors[o.crop_code]) || st.fill;
          const cx = o.x + o.w / 2, cy = o.y + o.l / 2;
          const sel = p.selected === o.id;
          const bad = p.issuesFor.has(o.id);
          return (
            <g key={o.id} transform={`rotate(${o.rotation || 0} ${cx} ${cy})`} onPointerDown={(e) => { e.stopPropagation(); onPointerDown(e, o); }} style={{ cursor: p.tool === 'select' ? 'move' : undefined }}>
              {o.type === 'tree' || o.type === 'water_tank'
                ? <ellipse cx={cx} cy={cy} rx={o.w / 2} ry={o.l / 2} fill={fill} fillOpacity={0.85} stroke={sel ? '#E65100' : bad ? '#D32F2F' : '#333'} strokeWidth={sw * (sel || bad ? 3 : 1)} />
                : <rect x={o.x} y={o.y} width={o.w} height={o.l} fill={fill} fillOpacity={o.type === 'greenhouse' ? 0.5 : 0.8}
                    stroke={sel ? '#E65100' : bad ? '#D32F2F' : '#333'} strokeWidth={sw * (sel || bad ? 3 : 1)} strokeDasharray={bad && !sel ? `${sw * 4}` : undefined} />}
            </g>
          );
        })}
        {/* plant rows rendered after objects so they sit on top; positions are already rotated */}
        <g pointerEvents="none">
          {plantRows.filter((pr) => !p.hiddenTypes || !doc.objects.some((o) => o.id === pr.id && p.hiddenTypes!.has(o.type))).map((pr) => pr.rows.map((r) => (
            <g key={`${pr.id}-${r.row}`}>
              <line x1={r.x1} y1={r.y1} x2={r.x2} y2={r.y2} stroke="#33691E" strokeWidth={sw * 0.7} strokeOpacity={0.6} />
              {r.plants.map(([x, y], i) => <circle key={i} cx={x} cy={y} r={Math.max(sw * 1.5, 0.04)} fill="#1B5E20" />)}
            </g>
          )))}
        </g>
        {ring.length > 0 && <g pointerEvents="none">
          <polyline points={[...ring, ...(hover && p.tool === 'boundary' ? [hover] : [])].map((q) => q.join(',')).join(' ')} fill="none" stroke="#E65100" strokeWidth={sw * 2} strokeDasharray={`${sw * 4}`} />
          {ring.map((q, i) => <circle key={i} cx={q[0]} cy={q[1]} r={sw * (i === 0 ? 6 : 4)} fill={i === 0 ? '#E65100' : '#FF9800'} />)}
        </g>}
        {measure.length > 0 && <g pointerEvents="none" stroke="#1565C0" strokeWidth={sw * 2}>
          {measure.length === 2 && <line x1={measure[0][0]} y1={measure[0][1]} x2={measure[1][0]} y2={measure[1][1]} />}
          {measure.map((m, i) => <circle key={i} cx={m[0]} cy={m[1]} r={sw * 4} fill="#1565C0" />)}
        </g>}
      </g>
      {/* labels in unflipped space so text is upright */}
      <g pointerEvents="none" fontFamily="sans-serif">
        {p.tool === 'boundary' && <text x={view.x + view.w * 0.01} y={view.y + view.h * 0.07} fontSize={view.w / 70} fill="#E65100">{ring.length < 3 ? 'Click to add boundary vertices' : 'Click the first or last vertex to close the boundary'} · Esc cancels</text>}
        {doc.objects.filter((o) => o.label && (!p.hiddenTypes || !p.hiddenTypes.has(o.type))).map((o) => (
          <text key={o.id} x={o.x + o.w / 2} y={L - (o.y + o.l / 2)} fontSize={Math.max(view.w / 80, Math.min(o.w, o.l) / 5)} textAnchor="middle" dominantBaseline="middle" fill="#000" fillOpacity={0.75}>{o.label}</text>
        ))}
        {mDist != null && <text x={(measure[0][0] + measure[1][0]) / 2} y={L - (measure[0][1] + measure[1][1]) / 2} fontSize={view.w / 50} fill="#0D47A1" textAnchor="middle" stroke="#fff" strokeWidth={view.w / 800} paintOrder="stroke">{mDist.toFixed(2)} m</text>}
        {hover && <text x={view.x + view.w * 0.01} y={view.y + view.h * 0.03} fontSize={view.w / 70} fill="#555">x {hover[0].toFixed(2)} m · y {hover[1].toFixed(2)} m</text>}
      </g>
    </svg>
  );
});

export default LayoutCanvas2D;
