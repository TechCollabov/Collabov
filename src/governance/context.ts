import { createContext, useContext, type ReactNode } from 'react';

export interface InspectorContent {
  title: string;
  subtitle?: string;
  body: ReactNode;
}

export interface ShellApi {
  toast: (message: string) => void;
  openInspector: (content: InspectorContent) => void;
  closeInspector: () => void;
  approvalsWaiting: number;
  setApprovalsWaiting: (n: number) => void;
  /** Supplier view: which customer's shared engagements are shown. */
  supplierCustomer: string;
  setSupplierCustomer: (name: string) => void;
}

export const ShellContext = createContext<ShellApi | null>(null);

export function useShell(): ShellApi {
  const ctx = useContext(ShellContext);
  if (!ctx) throw new Error('useShell must be used inside the governance Shell');
  return ctx;
}
