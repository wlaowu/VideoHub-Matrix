import { useId } from 'react';

// A local illustration. The profiles are decorative, never assigned accounts.
export function StationArt({ mode }: { mode: 'paired' | 'empty' | 'pairing' }) {
  const id = useId();
  const paint = (name: string) => 'url(#' + id + name + ')';
  return (
    <svg
      className="station-art"
      viewBox="0 0 360 190"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={id + 'blue'} x1="0" x2=".8" y1="0" y2="1">
          <stop stopColor="#79BAFF" />
          <stop offset=".48" stopColor="#4879FF" />
          <stop offset="1" stopColor="#2447DF" />
        </linearGradient>
        <linearGradient id={id + 'paper'} x1=".3" y1="0" x2=".86" y2="1">
          <stop stopColor="white" />
          <stop offset="1" stopColor="#DAE8FF" />
        </linearGradient>
        <linearGradient id={id + 'side'} x1=".2" y1="0" x2=".5" y2="1">
          <stop stopColor="#D6E7FF" />
          <stop offset="1" stopColor="#91AFFC" />
        </linearGradient>
        <filter id={id + 'shadow'} x="-50%" y="-50%" width="210%" height="235%">
          <feDropShadow dx="1" dy="9" stdDeviation="8" floodColor="#244DB6" floodOpacity=".2" />
        </filter>
      </defs>
      <ellipse cx="183" cy="158" rx="114" ry="11" fill="#4C7ADE" opacity=".08" />
      <g stroke="#93B7FF" strokeWidth="1.2" opacity=".76">
        <ellipse
          cx="181"
          cy="96"
          rx="161"
          ry="46"
          transform="rotate(-16 181 96)"
          strokeDasharray="4 6"
        />
        <path d="M28 132c-3 24 45 28 89 25M255 40q72-16 80 8" />
      </g>
      <g transform="rotate(-14 186 88)" filter={paint('shadow')}>
        <rect x="107" y="27" width="144" height="111" rx="16" fill={paint('side')} />
        <rect x="106" y="23" width="144" height="111" rx="16" fill={paint('blue')} />
        <path d="M123 40h30" stroke="white" strokeWidth="5" opacity=".65" strokeLinecap="round" />
      </g>
      <g transform="rotate(8 195 102)" filter={paint('shadow')}>
        <rect x="116" y="46" width="146" height="106" rx="16" fill="#9FB8FF" />
        <rect
          x="114"
          y="42"
          width="146"
          height="106"
          rx="16"
          fill={paint('paper')}
          stroke="white"
          strokeWidth="2"
        />
        <rect x="125" y="52" width="124" height="71" rx="10" fill={paint('blue')} />
        <path
          d="M125 101q34-29 69-9t55-8v28q0 11-11 11H136q-11 0-11-11z"
          fill="#fff"
          opacity=".13"
        />
        <path d="M177 74q0-6 5-3l23 13q6 3 0 7l-23 13q-5 3-5-3z" fill="white" />
        <path d="M130 135h93" stroke="#C3D6FC" strokeWidth="5" strokeLinecap="round" />
        <path d="M130 135h38" stroke="#719BFF" strokeWidth="5" strokeLinecap="round" />
        <circle cx="239" cy="135" r="4" fill="#A3C1FF" />
      </g>
      <g transform="rotate(-10 106 114)" filter={paint('shadow')}>
        <rect x="69" y="82" width="76" height="70" rx="15" fill="#BCD2FF" />
        <rect
          x="68"
          y="79"
          width="76"
          height="70"
          rx="15"
          fill={paint('paper')}
          stroke="white"
          strokeWidth="2"
        />
        <circle cx="106" cy="104" r="11" fill={paint('blue')} />
        <path
          d="M86 132c0-9 9-15 20-15s20 6 20 15a2 2 0 0 1-2 2H88a2 2 0 0 1-2-2Z"
          fill={paint('blue')}
        />
      </g>
      <g filter={paint('shadow')}>
        <circle cx="259" cy="126" r="23" fill={paint('blue')} stroke="white" strokeWidth="3" />
        <g stroke="white" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
          {mode === 'paired' ? (
            <path d="m249 126 7 7 13-15" />
          ) : mode === 'empty' ? (
            <>
              <circle cx="257" cy="123" r="8" />
              <path d="m263 130 6 6" />
            </>
          ) : (
            <path d="M250 121a10 10 0 0 1 18-1m0-6v7h-7m7 10a10 10 0 0 1-18 1m0 6v-7h7" />
          )}
        </g>
      </g>
      <path d="M68 32q0 12 12 12-12 0-12 12 0-12-12-12 12 0 12-12" fill="#7DB1FF" />
      <path d="M304 95q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9" fill="#6190FC" />
      <circle cx="289" cy="69" r="5" fill="#9CD8FF" />
      <circle cx="35" cy="144" r="4.5" fill="#7599FF" />
    </svg>
  );
}
