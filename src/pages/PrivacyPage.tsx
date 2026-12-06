import React from 'react';
import { Link } from 'react-router-dom';
import { openCookieSettings } from '../lib/cookieConsent';

const PrivacyPage: React.FC = () => (
  <div className="min-h-screen bg-gray-50 py-16">
    <div className="container mx-auto px-8 max-w-3xl">
      <h1 className="text-3xl font-bold text-[#0B2D59] mb-2">Privacy Policy</h1>
      <p className="text-sm text-gray-500 mb-8">Last updated: December 2026 · Rapman Services Private Limited</p>
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 mb-8">
        <p className="text-sm text-amber-800 font-medium">⚠️ Legal content pending solicitor review. Full Privacy Policy will be published before platform go-live.</p>
      </div>
      <div className="prose prose-gray max-w-none space-y-6 text-gray-700">
        <p>This Privacy Policy explains how Rapman Services Private Limited ("Collabov") collects, uses, and protects your personal data in accordance with the UK General Data Protection Regulation (UK GDPR) and the Data Protection Act 2018.</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">Who is responsible</h2>
        <p>For the records inside a customer's workspace (contracts, engagements, evidence, people named in them), the customer organisation is the controller and Collabov processes the data on its behalf under a <Link to="/legal/dpa" className="text-[#0070F3] hover:underline">data processing agreement</Link>. Collabov is the controller for platform accounts, marketing, the supplier directory, and published grades and reviews; this notice covers those.</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">Data We Collect</h2>
        <p>Account information (name, business email, organisation, role), sign-in and security records, billing contact and payment details processed by Stripe, support requests, and pseudonymous product measurement about which features are used (never the content of your records). Supplier staff may be named in a customer's records, for example in timesheets or evidence; the customer is responsible for that data and tells them about it (UK GDPR Article 14).</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">How We Use Your Data</h2>
        <p>To provide and secure the service, send the emails you need (and set-up emails you can switch off), answer support requests, bill for plans, run the supplier directory and grades, and improve the product. We do not sell your data, and we do not use customer data to train AI models. See our <Link to="/legal/subprocessors" className="text-[#0070F3] hover:underline">sub-processors</Link>.</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">Your Rights (UK GDPR)</h2>
        <p>You have the right to access, correct, or delete your data. To request a data export (Article 20), email support@collabov.com — we will respond within 30 days. You can also <Link to="/data-rights" className="text-[#0070F3] hover:underline">prepare a request on our data rights page</Link>.</p>
        <h2 id="cookies" className="text-xl font-semibold text-[#0B2D59] scroll-mt-24">Cookies</h2>
        <p>Essential cookies keep you signed in and protect the site; they are always on. Analytics and marketing cookies are used only if you opt in, and you can change your choice at any time from <button type="button" onClick={openCookieSettings} className="text-[#0070F3] hover:underline">cookie settings</button>.</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">Data Retention</h2>
        <p>Account data is retained for the duration of your account. Contract and payment records are retained for 7 years for legal compliance.</p>
        <h2 className="text-xl font-semibold text-[#0B2D59]">Contact</h2>
        <p>For data protection queries: privacy@collabov.com. Our Data Protection Officer can be contacted at the same address.</p>
        <p className="text-sm text-gray-400 mt-8">Full legally-reviewed Privacy Policy will replace this placeholder before platform launch.</p>
      </div>
    </div>
  </div>
);

export default PrivacyPage;
