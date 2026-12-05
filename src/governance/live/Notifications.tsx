import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ago, listNotifications, markRead, type Notification } from './api';

/** The bell menu for a real workspace (P1.24 notification catalogue, in-app channel). */
export function LiveNotifications({ tenant, onClose, onRead }: { tenant: string; onClose: () => void; onRead: () => void }) {
  const navigate = useNavigate();
  const [items, setItems] = useState<Notification[] | null>(null);
  useEffect(() => {
    listNotifications(tenant).then(setItems).catch(() => setItems([]));
    const close = (e: MouseEvent) => { if (!(e.target as HTMLElement).closest('[data-gv-bell]')) onClose(); };
    const t = setTimeout(() => document.addEventListener('mousedown', close), 0);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', close); };
  }, [tenant, onClose]);
  const open = (n: Notification) => {
    void markRead([n.id]);
    onClose();
    if (n.link) navigate(n.link);
  };
  const readAll = async () => {
    await markRead();
    setItems(l => (l ?? []).map(n => ({ ...n, read_at: n.read_at ?? new Date().toISOString() })));
    onRead();
  };
  const unread = (items ?? []).filter(n => !n.read_at).length;
  return (
    <motion.div data-gv-bell initial={{ opacity: 0, y: -6, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.97, transition: { duration: 0.12 } }}
                style={{ transformOrigin: 'top right' }} className="gv-glass-blur absolute right-0 top-[46px] z-20 w-[340px] max-w-[calc(100vw-24px)] rounded-xl bg-gv-glass-strong p-1.5 shadow-gv" role="menu" aria-label="Notifications">
      <div className="flex items-center justify-between px-2.5 py-1.5 text-[13px] text-gv-fg3">
        <span>Notifications</span>
        {unread > 0 && <button type="button" className="text-gv-accent hover:underline" onClick={readAll}>Mark all read</button>}
      </div>
      {items === null && <p className="px-2.5 py-2 text-[14px] text-gv-fg3">Loading…</p>}
      {items?.length === 0 && <p className="px-2.5 py-2 text-[14px] text-gv-fg3">Nothing yet. You'll hear about approvals, key dates and exceptions here.</p>}
      <div className="max-h-[60vh] overflow-y-auto">
        {items?.map(n => (
          <button key={n.id} type="button" role="menuitem" onClick={() => open(n)} className="group flex w-full gap-2 rounded-lg px-2.5 py-2 text-left hover:bg-gv-accent hover:text-gv-accent-ink">
            <span className={`mt-1.5 h-2 w-2 flex-none rounded-full ${n.read_at ? 'bg-transparent' : 'bg-gv-accent group-hover:bg-white'}`} aria-hidden />
            <span className="min-w-0">
              <b className="block">{n.title}</b>
              {n.body && <small className="block text-[13px] text-gv-fg3 group-hover:text-current group-hover:opacity-80">{n.body}</small>}
              <small className="block text-[12.5px] text-gv-fg3 group-hover:text-current group-hover:opacity-80">{ago(n.created_at)}</small>
            </span>
          </button>
        ))}
      </div>
    </motion.div>
  );
}
