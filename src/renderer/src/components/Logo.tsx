export default function Logo({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden>
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#8fa8ff" />
          <stop offset="1" stopColor="#c792ea" />
        </linearGradient>
      </defs>
      <rect x="4" y="4" width="56" height="56" rx="16" fill="url(#lg)" />
      <path d="M24 22 L14 32 L24 42" stroke="#0f131b" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M40 22 L50 32 L40 42" stroke="#0f131b" strokeWidth="5" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M32 20 l2.6 7.4 7.4 2.6 -7.4 2.6 -2.6 7.4 -2.6 -7.4 -7.4 -2.6 7.4 -2.6z" fill="#0f131b" />
    </svg>
  )
}
