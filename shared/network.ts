/**
 * Irrigation network model and steady-state hydraulic analysis (FR-020), shared by
 * the API and the browser designer so both give identical results.
 *
 * Method (branched / tree networks, one supply point):
 *  - Flow in each pipe = sum of outlet demands downstream (+ the pipe's own uniformly
 *    spaced outlets for laterals).
 *  - Friction: Hazen-Williams (SI), hf = 10.67 L Q^1.852 / (C^1.852 D^4.87).
 *    Laterals/manifolds with n uniformly spaced outlets use the Christiansen F factor.
 *  - Minor (fitting) losses as a % of friction; valves add K v²/2g.
 *  - Pressure head at a node = parent head - losses - (z_node - z_parent).
 *  - Supply: either a known pressure head at the source (e.g. municipal / tank
 *    elevation) or "pump": the required pump head is the head that just satisfies the
 *    most critical outlet; pump power = ρ g Q H / η.
 *  - Checks: outlet pressure below requirement, velocity above the limit
 *    (default 1.5 m/s), pressure variation between outlets above 20 % (the usual drip
 *    design limit, ≈10 % flow variation for emitters with exponent 0.5).
 * Looped networks are rejected: they need an iterative (Hardy Cross / gradient) solver.
 */

export type NodeKind = 'source' | 'junction' | 'valve' | 'outlet';
export type PipeRole = 'main' | 'sub_main' | 'manifold' | 'lateral';

export interface NetNode {
  id: string;
  kind: NodeKind;
  x: number;              // local metres, same frame as the layout document
  y: number;
  z?: number;             // elevation, m (else taken from layout terrain, else 0)
  label?: string;
  supply_head_m?: number; // source: available pressure head; omit to size a pump
  flow_l_h?: number;      // outlet: demand
  emitter_type?: string;  // outlet: e.g. "drip 2 L/h x 400" (stored with the zone)
  min_pressure_bar?: number; // outlet: required operating pressure
  valve_k?: number;       // valve: minor-loss coefficient (fully open gate ~0.2, globe ~10)
}

export interface NetPipe {
  id: string;
  from: string;
  to: string;
  role: PipeRole;
  inner_diameter_mm: number;
  c?: number;              // Hazen-Williams C (PE ~140-150, PVC ~150, steel ~120)
  length_m?: number;       // else straight-line length between the nodes
  material?: string;
  outlets?: number;        // uniformly spaced outlets along this pipe (laterals)
  outlet_flow_l_h?: number; // flow of each of those outlets
}

export interface IrrigationNetwork {
  zone_id?: number;
  nodes: NetNode[];
  pipes: NetPipe[];
  minor_loss_pct?: number;     // default 10
  max_velocity_m_s?: number;   // default 1.5
  pump_efficiency_pct?: number; // default 65
}

export interface NetIssue { severity: 'error' | 'warning'; ref?: string; message: string }

export const STANDARD_ID_MM = [12, 13.6, 16, 20.4, 26, 32.6, 40.8, 51.4, 61.4, 73.6, 90, 102.2, 115, 130.8, 147.2, 163.6, 184, 204.6, 229.2, 257.8, 290.6];

const G = 9.81;
const BAR_M = 10.197; // 1 bar = 10.197 m of water

export function hwHeadLoss(lengthM: number, flowM3s: number, diameterM: number, c = 140): number {
  if (flowM3s <= 0) return 0;
  return (10.67 * lengthM * Math.pow(flowM3s, 1.852)) / (Math.pow(c, 1.852) * Math.pow(diameterM, 4.87));
}

export function christiansenF(n: number, m = 1.852): number {
  if (n < 1) return 1;
  return 1 / (m + 1) + 1 / (2 * n) + Math.sqrt(m - 1) / (6 * n * n);
}

export function pipeLength(p: NetPipe, a: NetNode, b: NetNode) {
  return p.length_m != null && p.length_m > 0 ? p.length_m : Math.hypot(b.x - a.x, b.y - a.y);
}

const r = (v: number, dp = 3) => Math.round(v * Math.pow(10, dp)) / Math.pow(10, dp);

/** Smallest standard inner diameter keeping the velocity at or below vmax. */
export function suggestDiameter(flowM3s: number, vmax: number) {
  for (const d of STANDARD_ID_MM) if (flowM3s / (Math.PI * Math.pow(d / 2000, 2)) <= vmax) return d;
  return null;
}

export function analyzeNetwork(net: IrrigationNetwork, elevation?: (x: number, y: number) => number) {
  const issues: NetIssue[] = [];
  const nodes = new Map(net.nodes.map((n) => [n.id, n]));
  const minorPct = net.minor_loss_pct != null ? net.minor_loss_pct : 10;
  const vmax = net.max_velocity_m_s || 1.5;
  const eff = (net.pump_efficiency_pct || 65) / 100;
  const empty = { valid: false, issues, nodes: [] as any[], pipes: [] as any[], summary: null as any };

  if (net.nodes.length !== nodes.size) issues.push({ severity: 'error', message: 'duplicate node ids' });
  const sources = net.nodes.filter((n) => n.kind === 'source');
  if (sources.length !== 1) { issues.push({ severity: 'error', message: `exactly one source is required (found ${sources.length})` }); return empty; }
  for (const p of net.pipes) {
    if (!nodes.has(p.from) || !nodes.has(p.to)) issues.push({ severity: 'error', ref: p.id, message: `pipe ${p.id} connects a missing node` });
    if (p.from === p.to) issues.push({ severity: 'error', ref: p.id, message: `pipe ${p.id} starts and ends at the same node` });
    if (!(p.inner_diameter_mm > 0)) issues.push({ severity: 'error', ref: p.id, message: `pipe ${p.id} needs an inner diameter` });
  }
  for (const n of net.nodes) if (n.kind === 'outlet' && !(Number(n.flow_l_h) > 0)) issues.push({ severity: 'error', ref: n.id, message: `outlet ${n.label || n.id} needs a flow` });
  if (issues.some((i) => i.severity === 'error')) return empty;

  // adjacency; orient the tree away from the source with BFS
  const adj = new Map<string, { pipe: NetPipe; other: string }[]>();
  for (const n of net.nodes) adj.set(n.id, []);
  for (const p of net.pipes) { adj.get(p.from)!.push({ pipe: p, other: p.to }); adj.get(p.to)!.push({ pipe: p, other: p.from }); }
  const src = sources[0];
  const parent = new Map<string, { node: string; pipe: NetPipe } | null>([[src.id, null]]);
  const order: string[] = [src.id];
  for (let i = 0; i < order.length; i++) {
    for (const e of adj.get(order[i])!) {
      const par = parent.get(order[i]);
      if (par && par.pipe.id === e.pipe.id) continue;
      if (parent.has(e.other)) { issues.push({ severity: 'error', ref: e.pipe.id, message: 'the network contains a loop; only branched (tree) networks can be analysed' }); return empty; }
      parent.set(e.other, { node: order[i], pipe: e.pipe });
      order.push(e.other);
    }
  }
  for (const n of net.nodes) if (!parent.has(n.id)) issues.push({ severity: 'warning', ref: n.id, message: `${n.label || n.id} is not connected to the source` });

  const z = (n: NetNode) => (n.z != null ? n.z : elevation ? elevation(n.x, n.y) : 0);
  // flows: post-order accumulation (reverse BFS order)
  const nodeFlow = new Map<string, number>(); // m3/s leaving the network at or below this node
  const pipeFlow = new Map<string, number>();
  for (let i = order.length - 1; i >= 0; i--) {
    const n = nodes.get(order[i])!;
    let q = n.kind === 'outlet' ? Number(n.flow_l_h) / 3.6e6 : 0;
    for (const e of adj.get(n.id)!) { const pr = parent.get(e.other); if (pr && pr.node === n.id && pr.pipe.id === e.pipe.id) q += pipeFlow.get(e.pipe.id)!; }
    nodeFlow.set(n.id, q);
    const par = parent.get(n.id);
    if (par) {
      const own = par.pipe.outlets && par.pipe.outlet_flow_l_h ? (par.pipe.outlets * par.pipe.outlet_flow_l_h) / 3.6e6 : 0;
      pipeFlow.set(par.pipe.id, q + own);
    }
  }

  // heads: pre-order, relative to source pressure head 0
  const rel = new Map<string, number>([[src.id, 0]]);
  const pipeOut: any[] = [];
  for (const id of order.slice(1)) {
    const par = parent.get(id)!;
    const p = par.pipe, a = nodes.get(par.node)!, b = nodes.get(id)!;
    const L = pipeLength(p, a, b);
    const Q = pipeFlow.get(p.id)!;
    const D = p.inner_diameter_mm / 1000;
    const area = Math.PI * D * D / 4;
    const v = Q / area;
    const distributed = p.outlets && p.outlet_flow_l_h ? p.outlets : 0;
    // with distributed outlets the downstream node only receives the through-flow; friction of the full flow is scaled by F
    let hf = hwHeadLoss(L, Q, D, p.c || 140);
    if (distributed) {
      const through = Q - (p.outlets! * p.outlet_flow_l_h!) / 3.6e6;
      hf = through > 1e-12 ? hwHeadLoss(L, through, D, p.c || 140) + (hwHeadLoss(L, Q, D, p.c || 140) - hwHeadLoss(L, through, D, p.c || 140)) * christiansenF(distributed)
        : hwHeadLoss(L, Q, D, p.c || 140) * christiansenF(distributed);
    }
    const minor = hf * minorPct / 100 + (b.kind === 'valve' ? (b.valve_k != null ? b.valve_k : 0.5) * v * v / (2 * G) : 0);
    rel.set(id, rel.get(par.node)! - hf - minor - (z(b) - z(a)));
    if (v > vmax) {
      const s = suggestDiameter(Q, vmax);
      issues.push({ severity: 'warning', ref: p.id, message: `pipe ${p.id}: velocity ${r(v, 2)} m/s exceeds ${vmax} m/s${s ? `; use at least ${s} mm inner diameter` : ''}` });
    }
    pipeOut.push({ id: p.id, from: par.node, to: id, role: p.role, length_m: r(L, 2), inner_diameter_mm: p.inner_diameter_mm, flow_l_h: r(Q * 3.6e6, 1),
      flow_m3_h: r(Q * 3600, 3), velocity_m_s: r(v, 3), friction_loss_m: r(hf, 3), minor_loss_m: r(minor, 3), f_factor: distributed ? r(christiansenF(distributed), 4) : null });
  }

  // supply head: given, or the pump head that satisfies the most critical outlet
  const outlets = net.nodes.filter((n) => n.kind === 'outlet' && rel.has(n.id));
  const need = (n: NetNode) => (n.min_pressure_bar != null ? n.min_pressure_bar : 1) * BAR_M;
  const required = outlets.length ? Math.max(0, ...outlets.map((n) => need(n) - rel.get(n.id)!)) : 0;
  const head = src.supply_head_m != null ? src.supply_head_m : required;
  const totalQ = nodeFlow.get(src.id)!;

  const nodeOut = net.nodes.filter((n) => rel.has(n.id)).map((n) => {
    const h = head + rel.get(n.id)!;
    const o: any = { id: n.id, kind: n.kind, label: n.label, elevation_m: r(z(n), 2), pressure_head_m: r(h, 2), pressure_bar: r(h / BAR_M, 3) };
    if (n.kind === 'outlet') {
      o.required_bar = r(need(n) / BAR_M, 3);
      if (h < need(n) - 1e-6) issues.push({ severity: 'error', ref: n.id, message: `${n.label || n.id}: ${r(h / BAR_M, 2)} bar available, ${r(need(n) / BAR_M, 2)} bar required` });
    }
    if (h < 0) issues.push({ severity: 'error', ref: n.id, message: `${n.label || n.id}: negative pressure (${r(h, 1)} m); water will not reach it` });
    return o;
  });

  const ps = nodeOut.filter((n) => n.kind === 'outlet').map((n) => n.pressure_head_m);
  let variation: number | null = null;
  if (ps.length > 1) {
    const mx = Math.max(...ps), mn = Math.min(...ps), avg = ps.reduce((s, v) => s + v, 0) / ps.length;
    variation = avg > 0 ? r(((mx - mn) / avg) * 100, 1) : null;
    if (variation != null && variation > 20) issues.push({ severity: 'warning', message: `outlet pressure varies by ${variation}% (design limit 20%): consider pressure-compensating emitters, larger pipes or pressure regulators` });
  }

  const pump = src.supply_head_m == null ? {
    required_head_m: r(required, 2), required_head_bar: r(required / BAR_M, 3), flow_m3_h: r(totalQ * 3600, 3),
    hydraulic_power_kw: r(1000 * G * totalQ * required / 1000, 3), shaft_power_kw: r(1000 * G * totalQ * required / 1000 / eff, 3), efficiency_pct: eff * 100,
    note: 'Pump head at the source node; add suction lift and well drawdown for a well pump.',
  } : null;
  if (src.supply_head_m != null && required > src.supply_head_m + 1e-6) {
    issues.push({ severity: 'error', message: `source supplies ${r(src.supply_head_m / BAR_M, 2)} bar but ${r(required / BAR_M, 2)} bar is needed; add a booster pump or enlarge pipes` });
  }

  return {
    valid: !issues.some((i) => i.severity === 'error'),
    issues,
    nodes: nodeOut,
    pipes: pipeOut,
    summary: {
      total_flow_m3_h: r(totalQ * 3600, 3), total_flow_l_s: r(totalQ * 1000, 3), outlets: outlets.length,
      total_pipe_length_m: r(pipeOut.reduce((s, p) => s + p.length_m, 0), 1),
      pipe_length_by_role_m: pipeOut.reduce((m: Record<string, number>, p) => ({ ...m, [p.role]: r((m[p.role] || 0) + p.length_m, 1) }), {}),
      supply_head_m: r(head, 2), outlet_pressure_variation_pct: variation, pump,
      method: 'Hazen-Williams friction, Christiansen F for distributed outlets, minor losses as % of friction, branched network',
    },
  };
}
