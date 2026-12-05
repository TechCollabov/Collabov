import React, { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Copy, Mail, MapPin, Phone, Send, Facebook, Twitter, Linkedin, Instagram } from 'lucide-react';

import Hero from '../components/ui/Hero';
import SectionTitle from '../components/ui/SectionTitle';
import Seo from '../components/seo/Seo';
import { HONEYPOT_FIELD, MAX_LINKS, checkSubmission, recordAttempt } from '../lib/spamGuard';

const SUBJECTS: Record<string, string> = {
  general: 'General Inquiry',
  vendor: 'Become a Vendor',
  client: 'Find a Vendor',
  support: 'Technical Support',
  other: 'Other',
};

const LIMITS = { name: 80, email: 254, company: 120, message: 3000 };
const fieldClass = 'w-full px-4 py-3 rounded-md border border-secondary-300 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent';

interface Prepared { to: string; subject: string; body: string }

const ContactPage: React.FC = () => {
  // There is no message service yet: the form checks the message, then prepares
  // an email for the visitor to send. It never claims a message was sent.
  const startedAt = useRef(Date.now());
  const [values, setValues] = useState({ firstName: '', lastName: '', email: '', company: '', subject: '', message: '', [HONEYPOT_FIELD]: '' });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const [copied, setCopied] = useState(false);

  const set = (k: keyof typeof values) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
    setValues(v => ({ ...v, [k]: e.target.value }));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    const next: Record<string, string> = {};
    if (!values.firstName.trim()) next.firstName = 'Enter your first name.';
    if (!values.lastName.trim()) next.lastName = 'Enter your last name.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email.trim())) next.email = 'Enter an email address we can reply to, like name@company.com.';
    if (!values.subject) next.subject = 'Choose what your message is about.';
    if (values.message.trim().length < 10) next.message = 'Write a little more so we can help, at least 10 characters.';
    setErrors(next);
    if (Object.keys(next).length) return;

    const verdict = checkSubmission({ honeypot: values[HONEYPOT_FIELD], startedAt: startedAt.current, message: values.message });
    if (!verdict.ok) {
      setNotice(
        verdict.reason === 'honeypot'
          ? "We couldn't prepare your message. Please email us directly at hello@collabov.com."
          : verdict.reason === 'too-fast'
          ? 'That was quick. Check your message, then press the button again.'
          : verdict.reason === 'too-many-links'
            ? `Please include no more than ${MAX_LINKS} links. Links are the most common sign of spam.`
            : "You've prepared several messages in the last few minutes. Wait a little, or email us directly at hello@collabov.com.",
      );
      if (verdict.reason === 'too-fast') startedAt.current = 0;
      return;
    }

    recordAttempt();
    const to = values.subject === 'support' ? 'support@collabov.com' : 'hello@collabov.com';
    const name = `${values.firstName.trim()} ${values.lastName.trim()}`;
    setPrepared({
      to,
      subject: `${SUBJECTS[values.subject]}: ${name}${values.company.trim() ? `, ${values.company.trim()}` : ''}`,
      body: `${values.message.trim()}\n\n${name}\n${values.email.trim()}${values.company.trim() ? `\n${values.company.trim()}` : ''}`,
    });
  };

  const copy = async () => {
    if (!prepared) return;
    try {
      await navigator.clipboard.writeText(`To: ${prepared.to}\nSubject: ${prepared.subject}\n\n${prepared.body}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const err = (k: string) => errors[k] ? <p id={`${k}-err`} className="mt-1 text-xs text-red-600">{errors[k]}</p> : null;
  const aria = (k: string) => ({ 'aria-invalid': !!errors[k], 'aria-describedby': errors[k] ? `${k}-err` : undefined });

  return (
    <>
      <Seo
        title="Contact Collabov"
        description="Get in touch with Collabov for questions about the platform or guidance on your IT outsourcing strategy."
        path="/contact"
      />
      <Hero
        title="Contact Us"
        subtitle="Have questions about our platform or need guidance with your outsourcing strategy? We're here to help."
        primaryCTA={{ text: "", link: "" }}
        backgroundImage="https://images.pexels.com/photos/3182812/pexels-photo-3182812.jpeg?auto=compress&cs=tinysrgb&w=1260&h=750&dpr=2"
      />

      {/* Contact Form Section */}
      {/* overflow-x-clip: the columns slide in from the side; keep them from widening the page on phones. */}
      <section className="section overflow-x-clip">
        <div className="container">
          <div className="grid md:grid-cols-2 gap-12">
            <motion.div
              initial={{ opacity: 0, x: -30 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6 }}
            >
              <SectionTitle 
                title="Get In Touch"
                subtitle="Fill out the form to prepare an email to our team. We reply within 24 hours."
              />
              
              {prepared ? (
                <div className="mt-8 space-y-5 rounded-xl border border-secondary-200 bg-white p-6" role="status">
                  <h3 className="text-xl font-semibold">Send your message</h3>
                  <p className="text-secondary-600">
                    Your message is ready but <b>not sent yet</b>. Send it from your email to{' '}
                    <span className="select-all font-medium text-secondary-900">{prepared.to}</span>.
                  </p>
                  <div className="rounded-lg bg-secondary-50 p-4 text-sm">
                    <p className="mb-2 font-medium text-secondary-900">{prepared.subject}</p>
                    <pre className="whitespace-pre-wrap font-sans text-secondary-700">{prepared.body}</pre>
                  </div>
                  <div className="flex flex-wrap gap-3">
                    <a
                      href={`mailto:${prepared.to}?subject=${encodeURIComponent(prepared.subject)}&body=${encodeURIComponent(prepared.body)}`}
                      className="btn-primary inline-flex items-center"
                    >
                      Open in my email app <Mail className="ml-2 h-4 w-4" />
                    </a>
                    <button type="button" onClick={copy} className="btn-secondary inline-flex items-center">
                      {copied ? 'Copied' : 'Copy message'} <Copy className="ml-2 h-4 w-4" />
                    </button>
                    <button type="button" onClick={() => { setPrepared(null); setCopied(false); }} className="px-2 text-sm font-medium text-secondary-600 hover:text-secondary-900">
                      Edit
                    </button>
                  </div>
                </div>
              ) : (
              <form onSubmit={handleSubmit} noValidate className="mt-8 space-y-6">
                {/* Bot trap: hidden from people and screen readers, skipped by keyboard. */}
                <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
                  <label htmlFor={HONEYPOT_FIELD}>Leave this field blank</label>
                  <input
                    type="text"
                    id={HONEYPOT_FIELD}
                    name={HONEYPOT_FIELD}
                    tabIndex={-1}
                    autoComplete="off"
                    value={values[HONEYPOT_FIELD]}
                    onChange={set(HONEYPOT_FIELD)}
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  <div>
                    <label htmlFor="firstName" className="block text-sm font-medium text-secondary-700 mb-1">First Name</label>
                    <input type="text" id="firstName" autoComplete="given-name" maxLength={LIMITS.name} value={values.firstName} onChange={set('firstName')} className={fieldClass} {...aria('firstName')} />
                    {err('firstName')}
                  </div>
                  <div>
                    <label htmlFor="lastName" className="block text-sm font-medium text-secondary-700 mb-1">Last Name</label>
                    <input type="text" id="lastName" autoComplete="family-name" maxLength={LIMITS.name} value={values.lastName} onChange={set('lastName')} className={fieldClass} {...aria('lastName')} />
                    {err('lastName')}
                  </div>
                </div>

                <div>
                  <label htmlFor="email" className="block text-sm font-medium text-secondary-700 mb-1">Email Address</label>
                  <input type="email" id="email" autoComplete="email" maxLength={LIMITS.email} value={values.email} onChange={set('email')} className={fieldClass} {...aria('email')} />
                  {err('email')}
                </div>

                <div>
                  <label htmlFor="company" className="block text-sm font-medium text-secondary-700 mb-1">Company Name <span className="font-normal text-secondary-400">(optional)</span></label>
                  <input type="text" id="company" autoComplete="organization" maxLength={LIMITS.company} value={values.company} onChange={set('company')} className={fieldClass} />
                </div>

                <div>
                  <label htmlFor="subject" className="block text-sm font-medium text-secondary-700 mb-1">Subject</label>
                  <select id="subject" value={values.subject} onChange={set('subject')} className={fieldClass} {...aria('subject')}>
                    <option value="">Select a subject</option>
                    {Object.entries(SUBJECTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                  {err('subject')}
                </div>

                <div>
                  <label htmlFor="message" className="block text-sm font-medium text-secondary-700 mb-1">Message</label>
                  <textarea id="message" rows={5} maxLength={LIMITS.message} value={values.message} onChange={set('message')} className={fieldClass} {...aria('message')}></textarea>
                  <div className="mt-1 flex justify-between gap-3">
                    <span>{err('message')}</span>
                    <span className="text-xs text-secondary-400 tabular-nums">{values.message.length} / {LIMITS.message}</span>
                  </div>
                </div>

                {notice && <p role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">{notice}</p>}

                <button type="submit" className="btn-primary inline-flex items-center">
                  Prepare Message <Send className="ml-2 h-4 w-4" />
                </button>
              </form>
              )}
            </motion.div>
            
            <motion.div
              initial={{ opacity: 0, x: 30 }}
              whileInView={{ opacity: 1, x: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.6 }}
            >
              <SectionTitle 
                title="Contact Information"
                subtitle="Reach out directly or connect with us on social media"
              />
              
              <div className="mt-8 space-y-6">
                <div className="flex items-start space-x-4">
                  <div className="h-12 w-12 rounded-full bg-primary-100 flex items-center justify-center text-primary-600 flex-shrink-0">
                    <Mail className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold mb-1">Email</h3>
                    <p className="text-secondary-600 mb-1">For general inquiries:</p>
                    <a href="mailto:hello@collabov.com" className="text-primary-600 hover:text-primary-700 transition-colors">
                      hello@collabov.com
                    </a>
                    <p className="text-secondary-600 mt-2 mb-1">For support:</p>
                    <a href="mailto:support@collabov.com" className="text-primary-600 hover:text-primary-700 transition-colors">
                      support@collabov.com
                    </a>
                  </div>
                </div>
                
                <div className="flex items-start space-x-4">
                  <div className="h-12 w-12 rounded-full bg-primary-100 flex items-center justify-center text-primary-600 flex-shrink-0">
                    <Phone className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold mb-1">Phone</h3>
                    <p className="text-secondary-600 mb-1">Main Office:</p>
                    <a href="tel:+441234567890" className="text-primary-600 hover:text-primary-700 transition-colors">
                      +44 (0) 123 456 7890
                    </a>
                    <p className="text-secondary-600 mt-2 mb-1">Support Hotline:</p>
                    <a href="tel:+441234567891" className="text-primary-600 hover:text-primary-700 transition-colors">
                      +44 (0) 123 456 7891
                    </a>
                  </div>
                </div>
                
                <div className="flex items-start space-x-4">
                  <div className="h-12 w-12 rounded-full bg-primary-100 flex items-center justify-center text-primary-600 flex-shrink-0">
                    <MapPin className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold mb-1">Location</h3>
                    <p className="text-secondary-600 mb-1">Headquarters:</p>
                    <p>123 Tech Hub Street<br />London, EC2A 4NS<br />United Kingdom</p>
                  </div>
                </div>
                
                <div className="pt-6 border-t border-secondary-200">
                  <h3 className="text-lg font-semibold mb-4">Connect With Us</h3>
                  <div className="flex space-x-4">
                    <a href="#" className="h-10 w-10 rounded-full bg-secondary-100 flex items-center justify-center text-secondary-600 hover:bg-primary-100 hover:text-primary-600 transition-colors" aria-label="Facebook">
                      <Facebook size={20} />
                    </a>
                    <a href="#" className="h-10 w-10 rounded-full bg-secondary-100 flex items-center justify-center text-secondary-600 hover:bg-primary-100 hover:text-primary-600 transition-colors" aria-label="Twitter">
                      <Twitter size={20} />
                    </a>
                    <a href="#" className="h-10 w-10 rounded-full bg-secondary-100 flex items-center justify-center text-secondary-600 hover:bg-primary-100 hover:text-primary-600 transition-colors" aria-label="LinkedIn">
                      <Linkedin size={20} />
                    </a>
                    <a href="#" className="h-10 w-10 rounded-full bg-secondary-100 flex items-center justify-center text-secondary-600 hover:bg-primary-100 hover:text-primary-600 transition-colors" aria-label="Instagram">
                      <Instagram size={20} />
                    </a>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Map Section */}
      <section className="section bg-secondary-50 pb-0">
        <div className="container text-center mb-12">
          <SectionTitle 
            title="Our Location"
            subtitle="Visit our office or contact us online"
            centered={true}
          />
        </div>
        
        <div className="h-96 w-full bg-secondary-200 flex items-center justify-center">
          <p className="text-secondary-600">Interactive map would be embedded here</p>
        </div>
      </section>
    </>
  );
};

export default ContactPage;