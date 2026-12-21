/**
 * Graphical irrigation network designer (FR-020). Draws sources, junctions, valves and
 * outlets connected by pipes over a layout document (field, beds, terrain), in the same
 * local metre frame. Hydraulics come from shared/network.ts, the same code the API uses.
 */
import { Box, Button, ButtonGroup, MenuItem, TextField, Tooltip, Typography } from '@mui/material';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { corners, LayoutDocument } from '../../shared/layout';
import { IrrigationNetwork, NetNode, NetPipe, NodeKind, PipeRole } from '../../shared/network';

export type Tool = 'select' | NodeKind | 'pipe' | 'delete';
export type Selection = { type: 'node' | 'pipe'; id: string } | null;

export const PIPE_DEFAULTS: Record<PipeRole, Partial<NetPipe>> = {
  main: { inner_diameter_mm: 51.4, c: 150, material: 'PVC' },
  sub_main: { inner_diameter_mm: 40.8, c: 150, material: 'PVC' },
  manifold: { inner_diameter_mm: 32.6, c: 140, material: 'PE' },
  lateral: { inner_diameter_mm: 13.6, c: 140, material: 'PE' },
};
const NODE_DEFAULTS: Record<NodeKind, Partial<NetNode>> = {
  source: {},
  junction: {},
  valve: { valve_k: 0.5 },
  outlet: { flow_l_h: 500, min_pressure_bar: 1, emitter_type: 'drip block' },
};
const ROLE_WIDTH: Record<PipeRole, number> = { main: 5, sub_main: 4, manifold: 3, lateral: 2 };

function nextId(prefix: string, used: { id: string }[]) {
  let n = used.length + 1;
  const ids = new Set(used.map((u) => u.id));
  while (ids.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

/** Velocity colour: grey (none) → blue (low) → green → orange → red (above limit). */
function velocityColor(v: number | undefined, vmax: number) {
  if (v == null) return '#9E9E9E';
  if (v > vmax) return '#C62828';
  if (v > 0.8 * vmax) return '#EF6C00';
  if (v < 0.3) return '#1565C0';
  return '#2E7D32';
}

export default function NetworkDesigner({ doc, network, onChange, analysis, readOnly, selection, onSelect }: {
  doc: LayoutDocument;
  network: IrrigationNetwork;
  onChange: (n: IrrigationNetwork) => void;
  analysis: any;
  readOnly?: boolean;
  selection: Selection;
  onSelect: (s: Selection) => void;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [role, setRole] = useState<PipeRole>('main');
  const [pipeStart, setPipeStart] = useState<string | null>(null);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const drag = useRef<{ kind: 'node'; id: string } | { kind: 'pan'; sx: number; sy: number; view: View } | null>(null);
  const snap = 0.5;

  // ---- view box (world metres, y up)
  type View = { x: number; y: number; w: number; h: number };
  const fit = (): View => {
    const xs = [0, doc.field.width, ...network.nodes.map((n) => n.x)], ys = [0, doc.field.length, ...network.nodes.map((n) => n.y)];
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const pad = Math.max(2, 0.06 * Math.max(x1 - x0, y1 - y0));
    return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
  };
  const [view, setView] = useState<View>(fit);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setView(fit()), [doc.field.width, doc.field.length]);

  // wheel zoom needs a non-passive listener
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = toWorld(e.clientX, e.clientY);
      if (!p) return;
      const k = e.deltaY > 0 ? 1.15 : 1 / 1.15;
      setView((v) => ({ x: p[0] - (p[0] - v.x) * k, y: p[1] - (p[1] - v.y) * k, w: v.w * k, h: v.h * k }));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  const toWorld = (cx: number, cy: number): [number, number] | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const m = svg.getScreenCTM();
    if (!m) return null;
    const pt = svg.createSVGPoint();
    pt.x = cx; pt.y = cy;
    const p = pt.matrixTransform(m.inverse());
    return [p.x, -p.y];
  };
  const snapped = (p: [number, number]): [number, number] => [Math.round(p[0] / snap) * snap, Math.round(p[1] / snap) * snap];

  const vmax = network.max_velocity_m_s || 1.5;
  const pipeRes = useMemo(() => new Map<string, any>((analysis ? analysis.pipes : []).map((p: any) => [p.id, p])), [analysis]);
  const nodeRes = useMemo(() => new Map<string, any>((analysis ? analysis.nodes : []).map((n: any) => [n.id, n])), [analysis]);
  const flagged = useMemo(() => new Set<string>((analysis ? analysis.issues : []).filter((i: any) => i.ref).map((i: any) => i.ref)), [analysis]);
  const nodeById = useMemo(() => new Map(network.nodes.map((n) => [n.id, n])), [network.nodes]);

  // ---- edits
  const addNode = (kind: NodeKind, p: [number, number]) => {
    if (kind === 'source' && network.nodes.some((n) => n.kind === 'source')) { window.alert('A zone network has one source. Move or edit the existing one.'); return; }
    const id = nextId(kind === 'source' ? 'S' : kind === 'junction' ? 'J' : kind === 'valve' ? 'V' : 'O', network.nodes);
    onChange({ ...network, nodes: [...network.nodes, { id, kind, x: p[0], y: p[1], ...NODE_DEFAULTS[kind] }] });
    onSelect({ type: 'node', id });
  };
  const addPipe = (from: string, to: string) => {
    if (from === to) return;
    if (network.pipes.some((p) => (p.from === from && p.to === to) || (p.from === to && p.to === from))) return;
    const id = nextId('P', network.pipes);
    onChange({ ...network, pipes: [...network.pipes, { id, from, to, role, ...PIPE_DEFAULTS[role] } as NetPipe] });
    onSelect({ type: 'pipe', id });
  };
  const remove = (s: Selection) => {
    if (!s) return;
    if (s.type === 'node') onChange({ ...network, nodes: network.nodes.filter((n) => n.id !== s.id), pipes: network.pipes.filter((p) => p.from !== s.id && p.to !== s.id) });
    else onChange({ ...network, pipes: network.pipes.filter((p) => p.id !== s.id) });
    onSelect(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
      if (e.key === 'Escape') { setPipeStart(null); setTool('select'); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selection && !readOnly) remove(selection);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // ---- pointer handling
  const onBackgroundDown = (e: React.MouseEvent) => {
    const p = toWorld(e.clientX, e.clientY);
    if (!p) return;
    if (!readOnly && (tool === 'source' || tool === 'junction' || tool === 'valve' || tool === 'outlet')) { addNode(tool, snapped(p)); return; }
    if (tool === 'pipe') { setPipeStart(null); return; }
    onSelect(null);
    drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, view };
  };
  const onNodeDown = (e: React.MouseEvent, n: NetNode) => {
    e.stopPropagation();
    if (readOnly) { onSelect({ type: 'node', id: n.id }); return; }
    if (tool === 'delete') { remove({ type: 'node', id: n.id }); return; }
    if (tool === 'pipe') {
      if (!pipeStart) setPipeStart(n.id);
      else { addPipe(pipeStart, n.id); setPipeStart(n.id); } // chain: the end becomes the next start
      return;
    }
    onSelect({ type: 'node', id: n.id });
    if (tool === 'select') drag.current = { kind: 'node', id: n.id };
  };
  const onPipeDown = (e: React.MouseEvent, p: NetPipe) => {
    e.stopPropagation();
    if (!readOnly && tool === 'delete') { remove({ type: 'pipe', id: p.id }); return; }
    if (tool === 'select' || readOnly) onSelect({ type: 'pipe', id: p.id });
  };
  const onMove = (e: React.MouseEvent) => {
    const p = toWorld(e.clientX, e.clientY);
    setCursor(p);
    const d = drag.current;
    if (!d || !p) return;
    if (d.kind === 'node') {
      const [x, y] = snapped(p);
      const n = nodeById.get(d.id);
      if (n && (n.x !== x || n.y !== y)) onChange({ ...network, nodes: network.nodes.map((m) => (m.id === d.id ? { ...m, x, y } : m)) });
    } else {
      const svg = svgRef.current!;
      const k = d.view.w / svg.clientWidth;
      setView({ ...d.view, x: d.view.x - (e.clientX - d.sx) * k, y: d.view.y + (e.clientY - d.sy) * k });
    }
  };
  const onUp = () => { drag.current = null; };

  // ---- drawing helpers
  const px = view.w / 900; // ≈ one screen pixel in metres at the default size
  const r = 6 * px;
  const pipeStartNode = pipeStart ? nodeById.get(pipeStart) : null;
  const terrain = doc.terrain;

  const tools: [Tool, string, string][] = [['select', 'Select', 'Select and drag nodes; drag the background to pan; scroll to zoom'],
    ['source', 'Source', 'Pump or supply point (one per zone)'], ['junction', 'Junction', 'Pipe junction / tee'], ['valve', 'Valve', 'Zone or section valve (adds a K loss)'],
    ['outlet', 'Outlet', 'Emitter block, hydrant or sprinkler with a demand'], ['pipe', 'Pipe', 'Click two nodes; keep clicking to draw a chain. Esc ends'], ['delete', 'Delete', 'Click a node or pipe to delete it']];

  return (
    <Box>
      {!readOnly && <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center', mb: 1 }}>
        <ButtonGroup size="small">
          {tools.map(([t, l, tip]) => <Tooltip key={t} title={tip}><Button variant={tool === t ? 'contained' : 'outlined'} onClick={() => { setTool(t); setPipeStart(null); }}>{l}</Button></Tooltip>)}
        </ButtonGroup>
        {tool === 'pipe' && <TextField select size="small" label="New pipe role" value={role} onChange={(e) => setRole(e.target.value as PipeRole)} sx={{ width: 150 }}>
          {(Object.keys(PIPE_DEFAULTS) as PipeRole[]).map((k) => <MenuItem key={k} value={k}>{k.replace('_', '-')} ({PIPE_DEFAULTS[k].inner_diameter_mm} mm)</MenuItem>)}</TextField>}
        <Button size="small" onClick={() => setView(fit())}>Fit</Button>
        <Typography variant="caption" color="text.secondary">{cursor ? `x ${cursor[0].toFixed(1)} m, y ${cursor[1].toFixed(1)} m` : ''}{tool === 'pipe' && pipeStart ? ` · from ${pipeStart}` : ''}</Typography>
      </Box>}
      <svg ref={svgRef} viewBox={`${view.x} ${-(view.y + view.h)} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet"
        style={{ width: '100%', height: 520, background: '#FAFAF7', border: '1px solid #ddd', cursor: tool === 'select' ? 'default' : 'crosshair', userSelect: 'none' }}
        onMouseDown={onBackgroundDown} onMouseMove={onMove} onMouseUp={onUp} onMouseLeave={onUp}>
        {/* terrain as faint shaded cells */}
        {terrain && terrain.z.length === terrain.nx * terrain.ny && (() => {
          const zs = terrain.z, lo = Math.min(...zs), hi = Math.max(...zs), span = hi - lo || 1;
          const out: React.ReactNode[] = [];
          for (let j = 0; j < terrain.ny; j++) for (let i = 0; i < terrain.nx; i++) {
            const t = (zs[j * terrain.nx + i] - lo) / span;
            out.push(<rect key={`t${i}_${j}`} x={(i - 0.5) * terrain.cell} y={-(j + 0.5) * terrain.cell} width={terrain.cell} height={terrain.cell}
              fill={`rgb(${Math.round(120 + 110 * t)},${Math.round(160 + 60 * t)},${Math.round(110 + 40 * t)})`} opacity={0.35} />);
          }
          return <g pointerEvents="none">{out}</g>;
        })()}
        {/* field and layout objects as context */}
        <g pointerEvents="none">
          {doc.field.boundary && doc.field.boundary.length > 2
            ? <polygon points={doc.field.boundary.map(([x, y]) => `${x},${-y}`).join(' ')} fill="none" stroke="#795548" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeDasharray="6 4" />
            : <rect x={0} y={-doc.field.length} width={doc.field.width} height={doc.field.length} fill="none" stroke="#795548" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeDasharray="6 4" />}
          {doc.objects.map((o) => <polygon key={o.id} points={corners(o).map(([x, y]) => `${x},${-y}`).join(' ')}
            fill={o.type === 'bed' ? '#C5E1A5' : o.type === 'path' || o.type === 'road' ? '#E0E0E0' : '#D7CCC8'} opacity={0.6} stroke="#9E9E9E" strokeWidth={0.5} vectorEffect="non-scaling-stroke" />)}
        </g>
        {/* pipes */}
        {network.pipes.map((p) => {
          const a = nodeById.get(p.from), b = nodeById.get(p.to);
          if (!a || !b) return null;
          const res = pipeRes.get(p.id);
          const sel = selection && selection.type === 'pipe' && selection.id === p.id;
          return (
            <g key={p.id} onMouseDown={(e) => onPipeDown(e, p)} style={{ cursor: 'pointer' }}>
              <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="transparent" strokeWidth={12} vectorEffect="non-scaling-stroke" />
              {sel && <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke="#FFEB3B" strokeWidth={ROLE_WIDTH[p.role] + 6} vectorEffect="non-scaling-stroke" />}
              <line x1={a.x} y1={-a.y} x2={b.x} y2={-b.y} stroke={velocityColor(res && res.velocity_m_s, vmax)} strokeWidth={ROLE_WIDTH[p.role]} vectorEffect="non-scaling-stroke"
                strokeDasharray={p.outlets ? '8 3' : undefined} strokeLinecap="round" />
              {flagged.has(p.id) && <circle cx={(a.x + b.x) / 2} cy={-(a.y + b.y) / 2} r={r * 0.7} fill="#C62828" />}
            </g>
          );
        })}
        {pipeStartNode && cursor && <line x1={pipeStartNode.x} y1={-pipeStartNode.y} x2={cursor[0]} y2={-cursor[1]} stroke="#555" strokeDasharray="4 4" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {/* nodes */}
        {network.nodes.map((n) => {
          const res = nodeRes.get(n.id);
          const sel = selection && selection.type === 'node' && selection.id === n.id;
          const bad = flagged.has(n.id);
          const fill = n.kind === 'source' ? '#0D47A1' : n.kind === 'valve' ? '#6A1B9A' : n.kind === 'junction' ? '#455A64'
            : !res ? '#9E9E9E' : bad ? '#C62828' : '#2E7D32';
          const stroke = sel ? '#FFC107' : pipeStart === n.id ? '#FF5722' : '#fff';
          return (
            <g key={n.id} onMouseDown={(e) => onNodeDown(e, n)} style={{ cursor: 'pointer' }}>
              {n.kind === 'source' && <rect x={n.x - r * 1.4} y={-n.y - r * 1.4} width={r * 2.8} height={r * 2.8} fill={fill} stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
              {n.kind === 'valve' && <polygon points={`${n.x - r * 1.3},${-n.y - r} ${n.x + r * 1.3},${-n.y + r} ${n.x + r * 1.3},${-n.y - r} ${n.x - r * 1.3},${-n.y + r}`} fill={fill} stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
              {n.kind === 'junction' && <circle cx={n.x} cy={-n.y} r={r * 0.7} fill={fill} stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
              {n.kind === 'outlet' && <circle cx={n.x} cy={-n.y} r={r} fill={fill} stroke={stroke} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
              <text x={n.x + r * 1.6} y={-n.y - r * 0.4} fontSize={r * 1.8} fill="#333" pointerEvents="none">
                {n.label || n.id}{res && n.kind !== 'junction' ? ` · ${res.pressure_bar.toFixed(2)} bar` : ''}
              </text>
            </g>
          );
        })}
      </svg>
      <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 0.5 }}>
        {[['#1565C0', '< 0.3 m/s'], ['#2E7D32', 'OK'], ['#EF6C00', `> ${(0.8 * vmax).toFixed(2)} m/s`], ['#C62828', `> ${vmax} m/s / pressure too low`], ['#9E9E9E', 'not analysed']].map(([c, l]) => (
          <Typography key={l} variant="caption" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}><Box component="span" sx={{ width: 14, height: 4, bgcolor: c }} />{l}</Typography>))}
        <Typography variant="caption" color="text.secondary">Dashed pipe = laterals with emitters along it. ■ source ⧓ valve ● outlet</Typography>
      </Box>
    </Box>
  );
}
