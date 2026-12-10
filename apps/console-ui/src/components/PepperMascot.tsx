import type { PepperMood } from '@pepperai/shared';

interface PepperMascotProps {
  mood?: PepperMood;
  size?: number;
  speaking?: boolean;
}

export function PepperMascot({ mood = 'happy', size = 104, speaking = false }: PepperMascotProps) {
  const mouthPath =
    mood === 'excited' || mood === 'gaming'
      ? 'M 42 74 Q 60 92 78 74 Z'
      : mood === 'gentle-guard'
        ? 'M 46 78 Q 60 72 74 78'
        : mood === 'thinking' || mood === 'curious'
          ? 'M 48 77 Q 60 80 72 75'
          : speaking
            ? 'M 46 74 Q 60 88 74 74 Q 60 81 46 74 Z'
            : 'M 44 74 Q 60 86 76 74';

  const leftBrow =
    mood === 'curious' || mood === 'thinking'
      ? 'M 36 50 Q 44 44 52 49'
      : mood === 'gentle-guard'
        ? 'M 36 51 Q 44 47 52 46'
        : 'M 36 48 Q 44 43 52 48';

  const rightBrow =
    mood === 'curious' || mood === 'thinking'
      ? 'M 68 46 Q 76 41 84 48'
      : mood === 'gentle-guard'
        ? 'M 68 46 Q 76 47 84 51'
        : 'M 68 48 Q 76 43 84 48';

  return (
    <div
      className="mascot-float"
      style={{
        width: size,
        height: size,
        position: 'relative',
        flexShrink: 0
      }}
      aria-label={`Pepper AI mascot feeling ${mood}`}
    >
      <svg viewBox="0 0 120 120" width={size} height={size} role="img">
        <defs>
          <radialGradient id="pepperBodyGrad" cx="35%" cy="28%" r="72%">
            <stop offset="0%" stopColor="#FF7A45" />
            <stop offset="55%" stopColor="#E94A22" />
            <stop offset="100%" stopColor="#C13010" />
          </radialGradient>
        </defs>

        {speaking && (
          <>
            <circle cx="60" cy="66" r="50" fill="none" stroke="#E94A22" strokeWidth="2.5" opacity="0.22" />
            <circle cx="60" cy="66" r="56" fill="none" stroke="#0E8F90" strokeWidth="2" opacity="0.16" />
          </>
        )}

        {/* Green curly pepper stem & leaf */}
        <path
          d="M 59 26 C 58 14, 71 8, 76 14 C 79 18, 72 22, 68 20"
          fill="none"
          stroke="#15803D"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <path d="M 58 28 C 44 17, 34 25, 45 34 C 52 37, 57 33, 58 28 Z" fill="#22C55E" />
        <path d="M 60 28 C 72 20, 84 26, 74 35 C 67 38, 62 34, 60 28 Z" fill="#16A34A" />

        {/* Rounded friendly pepper body */}
        <path
          d="M 60 27 C 87 27, 98 47, 96 72 C 94 96, 78 108, 60 108 C 42 108, 26 96, 24 72 C 22 47, 33 27, 60 27 Z"
          fill="url(#pepperBodyGrad)"
        />

        {/* Glossy ceramic highlight */}
        <ellipse cx="41" cy="48" rx="7" ry="15" transform="rotate(-18 41 48)" fill="#FFFFFF" opacity="0.26" />

        {/* Eyebrows */}
        <path d={leftBrow} fill="none" stroke="#451004" strokeWidth="3.2" strokeLinecap="round" />
        <path d={rightBrow} fill="none" stroke="#451004" strokeWidth="3.2" strokeLinecap="round" />

        {/* Eyes */}
        <circle cx="45" cy="60" r="6.5" fill="#171E2E" />
        <circle cx="75" cy="60" r="6.5" fill="#171E2E" />
        <circle cx="47.2" cy="57.8" r="2.2" fill="#FFFFFF" />
        <circle cx="77.2" cy="57.8" r="2.2" fill="#FFFFFF" />

        {/* Rosy cheeks */}
        <ellipse cx="34" cy="69" rx="5" ry="3.2" fill="#FDE047" opacity="0.38" />
        <ellipse cx="86" cy="69" rx="5" ry="3.2" fill="#FDE047" opacity="0.38" />

        {/* Mouth */}
        <path
          d={mouthPath}
          fill={mood === 'excited' || mood === 'gaming' || speaking ? '#451004' : 'none'}
          stroke="#451004"
          strokeWidth="3.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Mini headset / spark when downloading or gaming */}
        {(mood === 'gaming' || mood === 'downloading') && (
          <path
            d="M 22 64 C 22 36, 98 36, 98 64"
            fill="none"
            stroke="#171E2E"
            strokeWidth="4.5"
            strokeLinecap="round"
          />
        )}
      </svg>
    </div>
  );
}
