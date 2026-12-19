// The FreazyKam mark: a bit cutting a groove into a board — the same drawing as the
// website's header (build/docsPlugin.ts) and the favicon. The board keeps its wood colour
// in both themes; the bit takes the text colour and the groove the background behind it,
// so it reads on either theme without a second file.
export default function Logo({ size = 20, groove = 'rgb(var(--bg-app))', className }: {
  size?: number          // height in px; the width follows (100 × 122)
  groove?: string        // the colour behind the mark, which the groove is cut in
  className?: string
}) {
  return (
    <svg width={Math.round(size * 100 / 122)} height={size} viewBox="0 0 100 122" aria-hidden="true" className={className}>
      <rect y="56.5" width="100" height="65.5" fill="#b45309" />
      <path d="M46.8 64C45 71 30 71 27.5 79 25 87 40 90 58 96 74 101 88 110 97 124" fill="none" stroke={groove} strokeWidth="9" strokeLinecap="round" />
      <rect x="27.3" width="39" height="16.6" rx="1.2" fill="currentColor" />
      <rect x="31.2" y="19.8" width="31.2" height="7.1" rx=".8" fill="currentColor" />
      <path d="M34.4 30H59.3V51.5L46.8 66 34.4 51.5Z" fill="currentColor" />
    </svg>
  )
}
