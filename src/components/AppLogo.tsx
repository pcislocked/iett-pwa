interface AppLogoProps {
  className?: string
  'aria-hidden'?: boolean
}

/**
 * Sarı Hat — geometric Istanbul bus SVG mark for iett-pwa.
 */
export default function AppLogo({
  className = 'w-6 h-6',
  'aria-hidden': ariaHidden = true,
}: AppLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      className={className}
      aria-hidden={ariaHidden}
    >
      <path
        fill="#fbbf24"
        stroke="#0a0a0f"
        strokeWidth="4"
        strokeLinejoin="round"
        d="M6 18Q6 2 22 2H42Q58 2 58 18V46Q58 52 54 54V60H44V54H20V60H10V54Q6 52 6 46Z"
      />
      <path
        fill="#0a0a0f"
        d="M12 20Q12 8 24 8H40Q52 8 52 20V34L40 40H24L12 34ZM12 40L24 44V48H12ZM52 40L40 44V48H52Z"
      />
      <rect x="24" y="12" width="16" height="4" rx="2" fill="#fbbf24" />
      <path
        fill="#00AFF0"
        d="M16 20H36L28 36H24L16 32ZM42 20H48V32L40 36H34Z"
      />
    </svg>
  )
}
