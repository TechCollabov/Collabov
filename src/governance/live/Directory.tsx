import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { Btn, Chip, Field, Note, PageHeader, Panel } from '../ui';
import { inputClass } from '../lib';
import { useLoad } from './api';
import { SUPPLIER_TYPE, cap } from './suppliersApi';
import { searchDirectory } from './supplierSideApi';
import { Loaded } from './parts';
import { PublicReputation } from './Reviews';

/** P1.6: your suppliers plus verified suppliers that opt in to discovery. */
export default function Directory() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const [f, setF] = useState({ type: '', service: '', location: '', certification: '', size: '' });
  const [q, setQ] = useState(f);
  const results = useLoad(() => searchDirectory(tenant, q), [tenant, q]);
  const submit = (e: FormEvent) => { e.preventDefault(); setQ(f); };
  return (
    <>
      <PageHeader title="Supplier directory" sub="Your own suppliers, plus suppliers whose company documents Collabov has reviewed and who chose to be found. No delivery metrics are shown." />
      <Panel className="mb-3.5">
        <form onSubmit={submit} className="grid gap-2.5 md:grid-cols-[repeat(5,minmax(0,1fr))_auto] md:items-end">
          <Field label="Type">
            <select className={inputClass} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>
              <option value="">Any</option>{Object.entries(SUPPLIER_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Service"><input className={inputClass} value={f.service} onChange={e => setF({ ...f, service: e.target.value })} placeholder="e.g. azure" /></Field>
          <Field label="Location"><input className={inputClass} value={f.location} onChange={e => setF({ ...f, location: e.target.value })} /></Field>
          <Field label="Certification"><input className={inputClass} value={f.certification} onChange={e => setF({ ...f, certification: e.target.value })} placeholder="e.g. ISO 27001" /></Field>
          <Field label="Size">
            <select className={inputClass} value={f.size} onChange={e => setF({ ...f, size: e.target.value })}>
              <option value="">Any</option>{['micro', 'small', 'medium', 'large'].map(s => <option key={s} value={s}>{cap(s)}</option>)}
            </select>
          </Field>
          <Btn type="submit" variant="primary" icon={<Search />}>Search</Btn>
        </form>
      </Panel>
      <Loaded {...results} empty={l => l.length === 0 && (
        <span>No suppliers match. Try fewer filters, or <Link className="font-semibold underline" to="/app/suppliers/new">add a supplier you already know</Link>.</span>
      )}>
        {l => (
          <div className="grid gap-3 md:grid-cols-2">
            {l.map(r => (
              <Panel key={`${r.source}-${r.supplier_id ?? r.supplier_tenant_id}`} className="flex flex-col gap-1.5">
                <div className="flex items-start gap-2">
                  <b className="min-w-0 flex-1 text-[15.5px]">{r.name}</b>
                  <Chip tone={r.source === 'yours' ? 'accent' : 'neutral'}>{r.source === 'yours' ? 'Your supplier' : 'Directory'}</Chip>
                </div>
                <span className="text-[14px] text-gv-fg3">{SUPPLIER_TYPE[r.supplier_type] ?? r.supplier_type}{r.location ? ` · ${r.location}` : ''} · {r.country}{r.size_band ? ` · ${r.size_band}` : ''}</span>
                {r.summary && <p className="text-[14px] text-gv-fg2">{r.summary}</p>}
                {r.services.length > 0 && <span className="text-[13.5px] text-gv-fg2">Says it offers: {r.services.join(', ')}</span>}
                {r.certifications.length > 0 && <span className="text-[13.5px] text-gv-fg2">Says it holds: {r.certifications.join(', ')}</span>}
                {r.badge && <Note tone={r.badge === 'Verification expired' ? 'warn' : 'good'} icon="info" className="!py-1.5 text-[13.5px]">{r.badge}</Note>}
                {r.why.length > 0 && <span className="text-[13px] text-gv-fg3">Why it matches: {r.why.join(' · ')}</span>}
                {r.supplier_tenant_id && <PublicReputation supplierTenant={r.supplier_tenant_id} />}
                <div className="mt-1 flex justify-end">
                  {r.source === 'yours' && r.supplier_id
                    ? <Btn size="sm" onClick={() => navigate(`/app/suppliers/${r.supplier_id}`)}>Open</Btn>
                    : <Btn size="sm" onClick={() => navigate(`/app/suppliers/new?name=${encodeURIComponent(r.name)}`)}>Add to my suppliers</Btn>}
                </div>
              </Panel>
            ))}
          </div>
        )}
      </Loaded>
    </>
  );
}
