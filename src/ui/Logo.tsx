/**
 * The TIDELINE wordmark, drawn stroke by stroke rather than set in any font. A rough-edge filter
 * gives it the look of paint on a boat's transom; the second I drops down as a line and hook.
 */
const LETTERS: string[] = [
  'M6 14 L58 11 M32 12 L30 84', // T
  'M84 13 L82 84', // I
  'M108 12 L106 84 M108 14 C150 12 162 30 160 50 C158 72 138 84 106 83', // D
  'M214 13 L182 13 L180 83 L216 82 M181 47 L208 46', // E
  'M238 12 L236 83 L276 82', // L
  'M298 12 L296 150 C296 170 268 170 266 150', // I, with the hook
  'M326 84 L330 13 L378 84 L382 12', // N
  'M438 13 L404 13 L402 83 L440 82 M403 47 L430 46', // E
];

export function Logo({ className }: { className?: string }): React.JSX.Element {
  return (
    <svg className={`logo-mark ${className ?? ''}`} viewBox="-6 -4 460 182" role="img" aria-label="TIDELINE">
      <defs>
        <filter id="logo-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.05" numOctaves="3" seed="4" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="4.5" />
        </filter>
      </defs>
      <g filter="url(#logo-rough)" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
        {LETTERS.map((d) => <path key={d} d={d} strokeWidth="11" />)}
        <path d="M2 108 C40 92 70 124 110 108 S180 92 222 108 S290 124 330 108 S410 94 448 108" strokeWidth="4.5" opacity="0.9" />
      </g>
    </svg>
  );
}
