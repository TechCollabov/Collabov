import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Lock, FileText, Headphones } from 'lucide-react';
import { openCookieSettings } from '../../lib/cookieConsent';

const Footer: React.FC = () => {
  return (
    <footer>
      {/* Pre-footer trust strip */}
      <div className="bg-[#0B2D59] text-white py-10">
        <div className="container mx-auto px-8">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8">
            <div className="flex items-start gap-4">
              <ShieldCheck className="h-8 w-8 text-blue-300 flex-shrink-0 mt-1" />
              <div>
                <div className="font-bold mb-1">A Person Confirms Every AI Suggestion</div>
                <div className="text-sm text-blue-200">Nothing AI reads from a contract is tracked until someone checks it</div>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <Lock className="h-8 w-8 text-blue-300 flex-shrink-0 mt-1" />
              <div>
                <div className="font-bold mb-1">Tamper-Evident Audit Trail</div>
                <div className="text-sm text-blue-200">Every change and approval is recorded in a chain that shows any edit</div>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <FileText className="h-8 w-8 text-blue-300 flex-shrink-0 mt-1" />
              <div>
                <div className="font-bold mb-1">Your Organisation's Data Only</div>
                <div className="text-sm text-blue-200">Each workspace is sealed off from every other at the database</div>
              </div>
            </div>
            <div className="flex items-start gap-4">
              <Headphones className="h-8 w-8 text-blue-300 flex-shrink-0 mt-1" />
              <div>
                <div className="font-bold mb-1">UK-Based Support</div>
                <div className="text-sm text-blue-200">A real human support team, not just a chatbot</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Main footer */}
      <div className="bg-gray-900 text-gray-300 py-12">
        <div className="container mx-auto px-8">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-10 mb-10">
            {/* Product */}
            <div>
              <h4 className="text-white font-semibold mb-5">Product</h4>
              <ul className="space-y-3 text-sm">
                <li><Link to="/how-it-works" className="hover:text-white transition-colors">How It Works</Link></li>
                <li><Link to="/signup" className="hover:text-white transition-colors">Import a Contract</Link></li>
                <li><Link to="/ai-use" className="hover:text-white transition-colors">How We Use AI</Link></li>
                <li><Link to="/security" className="hover:text-white transition-colors">Security</Link></li>
              </ul>
            </div>

            {/* Tools */}
            <div>
              <h4 className="text-white font-semibold mb-5">Tools</h4>
              <ul className="space-y-3 text-sm">
                <li><Link to="/ai-calculator" className="hover:text-white transition-colors">Savings Calculator</Link></li>
                <li><Link to="/ir35-guidance" className="hover:text-white transition-colors">IR35 Guidance</Link></li>
                <li className="flex items-center gap-2">
                  <Link to="/market-insight" className="hover:text-white transition-colors">Market Insight</Link>
                  <span className="text-xs bg-gray-700 text-gray-400 px-1.5 py-0.5 rounded">Coming Soon</span>
                </li>
              </ul>
            </div>

            {/* Company */}
            <div>
              <h4 className="text-white font-semibold mb-5">Company</h4>
              <ul className="space-y-3 text-sm">
                <li><Link to="/about" className="hover:text-white transition-colors">About Us</Link></li>
                <li><Link to="/careers" className="hover:text-white transition-colors">Careers</Link></li>
                <li><Link to="/blog" className="hover:text-white transition-colors">Blog</Link></li>
                <li><Link to="/contact" className="hover:text-white transition-colors">Contact Us</Link></li>
                <li><Link to="/partner" className="hover:text-white transition-colors">Partner Programme</Link></li>
              </ul>
            </div>

            {/* Legal & Support */}
            <div>
              <h4 className="text-white font-semibold mb-5">Legal & Support</h4>
              <ul className="space-y-3 text-sm">
                <li><Link to="/help" className="hover:text-white transition-colors">Help Centre</Link></li>
                <li><Link to="/faq" className="hover:text-white transition-colors">FAQs</Link></li>
                <li><Link to="/terms" className="hover:text-white transition-colors">Terms of Service</Link></li>
                <li><Link to="/privacy" className="hover:text-white transition-colors">Privacy Policy</Link></li>
                <li><Link to="/legal" className="hover:text-white transition-colors">Legal and policies</Link></li>
                <li><Link to="/status" className="hover:text-white transition-colors">Service status</Link></li>
                <li><Link to="/data-rights" className="hover:text-white transition-colors">Your Data Rights</Link></li>
                <li><Link to="/ai-use" className="hover:text-white transition-colors">How We Use AI</Link></li>
                <li><button type="button" onClick={openCookieSettings} className="hover:text-white transition-colors">Cookie Settings</button></li>
                <li><Link to="/ir35" className="hover:text-white transition-colors">IR35 Guidance</Link></li>
                <li><Link to="/security" className="hover:text-white transition-colors">Security</Link></li>
              </ul>
            </div>
          </div>

          <hr className="border-gray-700 mb-6" />

          <div className="flex flex-col md:flex-row justify-between items-center gap-4 text-sm text-gray-400">
            <div>
              <span>© 2026 Rapman Services Private Limited. All rights reserved. </span>
              <span>Collabov — Collaborate overseas with ease.</span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs bg-gray-700 text-gray-300 px-2 py-1 rounded font-medium">Stripe Verified</span>
              <span className="text-xs bg-gray-700 text-gray-300 px-2 py-1 rounded font-medium">Visa</span>
              <span className="text-xs bg-gray-700 text-gray-300 px-2 py-1 rounded font-medium">Mastercard</span>
              <span className="text-xs bg-gray-700 text-gray-300 px-2 py-1 rounded font-medium">Amex</span>
            </div>
          </div>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
