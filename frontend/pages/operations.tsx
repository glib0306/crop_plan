import { Button, Tab, Tabs } from '@mui/material';
import React, { useState } from 'react';
import { dateCol, numCol, RecordManager, today, useFarmsAndAllocations } from '../components/records';
import { ErrorNote, PageHeader } from '../components/ui';
import { api, errorText } from '../lib/api';

const OP_TYPES = ['land_preparation', 'seed_preparation', 'planting', 'irrigation', 'fertilization', 'cultivation', 'pest_management', 'disease_management', 'pruning', 'harvesting', 'post_harvest'];
const INVENTORY = ['seed', 'fertilizer', 'chemical', 'fuel', 'material', 'produce', 'other'];

export default function Operations() {
  const { farms, farmOpts, allocOpts } = useFarmsAndAllocations();
  const [tab, setTab] = useState(0);
  const [op, setOp] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const farmName = (id: number) => (farms.find((f) => f.id === id) || {}).name || id;

  const setStatus = (r: any, status: string, reload: () => void) =>
    api(`/operations/${r.id}`, { method: 'PUT', body: { status } }).then(() => { reload(); setTick(tick + 1); }).catch((e) => setError(errorText(e)));

  return (
    <>
      <PageHeader title="Farm operations" subtitle="Field operations and their tasks (FR-022), plus input inventory. Marking an operation done records today's date when none is given." />
      <ErrorNote error={error} />
      <Tabs value={tab} onChange={(_e, v) => setTab(v)} sx={{ mb: 2 }}><Tab label="Operations" /><Tab label="Inventory" /></Tabs>
      {tab === 0 && <>
        <RecordManager title="Operations" perm="operations.create" list={`/operations?limit=200&_=${tick}`} create="/operations" remove={(r) => `/operations/${r.id}`}
          onSelect={setOp} note="Click an operation to manage its tasks."
          fields={[{ k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts, required: true }, { k: 'allocation_id', label: 'Allocation', type: 'select', options: allocOpts },
            { k: 'operation_type', label: 'Type', type: 'select', options: OP_TYPES, required: true, default: 'planting' },
            { k: 'planned_date', label: 'Planned', type: 'date', default: today() }, { k: 'notes', label: 'Notes' }]}
          cols={[{ key: 'operation_type', label: 'Type', render: (r) => r.operation_type.replace(/_/g, ' ') }, { key: 'farm_id', label: 'Farm', render: (r) => farmName(r.farm_id) },
            { key: 'allocation_id', label: 'Allocation' }, dateCol('planned_date', 'Planned'), dateCol('completed_date', 'Done'), { key: 'status', label: 'Status' }]}
          actions={(r, reload) => <>
            {r.status === 'planned' && <Button size="small" onClick={() => setStatus(r, 'in_progress', reload)}>Start</Button>}
            {(r.status === 'planned' || r.status === 'in_progress') && <Button size="small" onClick={() => setStatus(r, 'done', reload)}>Done</Button>}
          </>} />
        {op && <RecordManager title={`Tasks – ${op.operation_type.replace(/_/g, ' ')} #${op.id}`} perm="operations.create"
          list={`/operations/tasks?operation_id=${op.id}`} create="/operations/tasks" remove={(r) => `/operations/tasks/${r.id}`} fixed={{ operation_id: op.id }}
          fields={[{ k: 'description', label: 'Description', required: true }, { k: 'labor_hours', label: 'Labour', type: 'number', unit: 'h' },
            { k: 'machine_hours', label: 'Machine', type: 'number', unit: 'h' }, { k: 'status', label: 'Status', type: 'select', options: ['open', 'done', 'cancelled'], default: 'open' }]}
          cols={[{ key: 'description', label: 'Task' }, numCol('labor_hours', 'Labour h', 1), numCol('machine_hours', 'Machine h', 1), { key: 'status', label: 'Status' }]}
          actions={(r, reload) => r.status === 'open' ? <Button size="small" onClick={() => api(`/operations/tasks/${r.id}`, { method: 'PUT', body: { status: 'done' } }).then(reload).catch((e) => setError(errorText(e)))}>Done</Button> : null} />}
      </>}
      {tab === 1 && <RecordManager title="Inventory" perm="operations.create" list="/inventory?limit=500" create="/inventory" remove={(r) => `/inventory/${r.id}`}
        fields={[{ k: 'name', label: 'Item', required: true }, { k: 'category', label: 'Category', type: 'select', options: INVENTORY, required: true, default: 'seed' },
          { k: 'farm_id', label: 'Farm', type: 'select', options: farmOpts }, { k: 'quantity', label: 'Quantity', type: 'number', required: true },
          { k: 'unit', label: 'Unit', required: true, default: 'kg' }, { k: 'unit_cost', label: 'Unit cost', type: 'number' }]}
        cols={[{ key: 'name', label: 'Item' }, { key: 'category', label: 'Category' }, numCol('quantity', 'Quantity', 2), { key: 'unit', label: 'Unit' }, numCol('unit_cost', 'Unit cost', 2),
          { key: 'value', label: 'Value', align: 'right', render: (r) => (r.unit_cost != null ? (Number(r.quantity) * Number(r.unit_cost)).toFixed(2) : '–') }]} />}
    </>
  );
}
