export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#0f2a27" stroke="#2dd4bf" strokeWidth="1.5" />
      <path d="M12.5 10.5 7 16l5.5 5.5" fill="none" stroke="#2dd4bf" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19.5 10.5 25 16l-5.5 5.5" fill="none" stroke="#e7eaee" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="16" cy="16" r="1.8" fill="#2dd4bf" />
    </svg>
  )
}
