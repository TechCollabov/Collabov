import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Send, Sparkles, Users } from 'lucide-react';
import { P } from '../paths';
import { Chip, Eyebrow, Note } from '../ui';
import { rise } from '../lib';

const ROUTES = [
  { to: P.addSupplier, icon: Users, grad: 'from-[#1E3A5F] to-[#2E86AB]', chip: ['Most customers start here', 'accent'] as const, title: 'I already have IT suppliers', body: 'Bring a supplier you already pay. Upload what you signed and see obligations, key dates and service levels in your first week.', cta: 'Add an existing supplier' },
  { to: P.intake, icon: Sparkles, grad: 'from-[#4a4ab0] to-[#6f6fe0]', chip: ['Conversational', 'ai'] as const, title: 'I have a new IT need', body: 'Describe it in plain words. We draft the brief, compare delivery options with Decision Compass and show suppliers who fit.', cta: 'Describe the need' },
  { to: P.inviteCustomer, icon: Send, grad: 'from-[#a2445a] to-[#d0705a]', chip: ['For suppliers · free', 'neutral'] as const, title: "I'm a supplier with a client", body: "Invite a customer you already serve. You prepare a private draft; they review it, edit it and decide. It's theirs once they accept.", cta: 'Bring a customer' },
];

export default function Start() {
  const navigate = useNavigate();
  return (
    <>
      <Eyebrow>Welcome to Collabov</Eyebrow>
      <h2 className="gv-display mb-1.5 mt-1 text-[23px] font-bold leading-tight md:text-[28px]">How are you starting?</h2>
      <p className="m-0 max-w-[60ch] text-gv-fg2">Pick the route that matches today. You can add the others later, and nothing here needs your supplier to sign up first.</p>
      <div className="mt-[22px] grid grid-cols-1 gap-4 lg:grid-cols-3">
        {ROUTES.map((r, i) => (
          <motion.button
            key={r.to}
            type="button"
            custom={i}
            variants={rise}
            initial="hidden"
            animate="show"
            onClick={() => navigate(r.to)}
            className="gv-lift group flex flex-col gap-2.5 rounded-[18px] border-[0.5px] border-gv-line bg-gv-glass-strong p-[22px] text-left shadow-gv-sm lg:min-h-[250px]"
          >
            <span className={`grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br text-white ${r.grad}`}><r.icon className="h-[22px] w-[22px]" aria-hidden /></span>
            <span><Chip tone={r.chip[1]} dot={false}>{r.chip[0]}</Chip></span>
            <h3 className="gv-display mt-1.5 text-[18px] font-semibold">{r.title}</h3>
            <p className="m-0 text-gv-fg2">{r.body}</p>
            <span className="mt-auto flex items-center gap-1.5 font-semibold text-gv-accent">
              {r.cta}
              <ArrowRight className="h-[15px] w-[15px] transition-transform duration-500 ease-spring group-hover:translate-x-1" aria-hidden />
            </span>
          </motion.button>
        ))}
      </div>
      <Note icon="shield" className="mt-[22px]">Sign up with your work email and a one-time code. Your workspace is private to your organisation; suppliers only ever see what you share with them.</Note>
      <p className="mt-3 text-[12px] text-gv-fg3">By signing up, you agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Terms of Service</a> and confirm you have read the <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Privacy Policy</a>.</p>
    </>
  );
}
