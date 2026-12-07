/** The Collabov name with its square mark, as in the workspace. */
export default function BrandMark({ className = '' }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2.5 text-lg font-bold tracking-tight text-gv-fg ${className}`}>
      <span aria-hidden className="grid h-8 w-8 place-items-center rounded-[9px] bg-gv-accent text-[15px] text-gv-accent-ink">C</span>
      Collabov
    </span>
  );
}
