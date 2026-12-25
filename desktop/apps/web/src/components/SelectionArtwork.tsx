/** Decorative film frames. The reader has no known page total. */
export function SelectionArtwork() {
  return (
    <svg className="selection-artwork" viewBox="0 0 200 144" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="selection-film" x1="0" y1="0" x2=".85" y2="1">
          <stop stopColor="#79caff" />
          <stop offset=".48" stopColor="#446aff" />
          <stop offset="1" stopColor="#233bd3" />
        </linearGradient>
      </defs>
      <ellipse cx="101" cy="117" rx="58" ry="7" fill="#4264ff" opacity=".12" />
      <g transform="rotate(9 107 72)" stroke="#80aaff">
        <rect x="67" y="27" width="101" height="73" rx="11" fill="#c3dbff" />
        <rect x="76" y="36" width="83" height="54" rx="5" fill="#edf6ff" />
      </g>
      <g transform="rotate(-8 92 77)">
        <rect x="37" y="43" width="117" height="77" rx="12" fill="#2540c3" />
        <rect
          x="37"
          y="40"
          width="117"
          height="77"
          rx="12"
          fill="url(#selection-film)"
          stroke="#a8d3ff"
        />
        <path
          d="M39 92Q77 60 152 60V105Q152 115 140 115H51Q39 115 39 104Z"
          fill="#153ada"
          opacity=".26"
        />
        <path
          d="M47 49H145M47 108H145"
          stroke="white"
          opacity=".75"
          strokeWidth="4"
          strokeDasharray="7 6"
        />
        <path d="M87 65Q87 61 91 63L113 76Q117 79 113 81L91 94Q87 96 87 92Z" fill="white" />
      </g>
      <path
        d="M49 14Q50 26 61 27Q50 28 49 40Q47 28 36 27Q47 26 49 14M171 88Q172 97 180 98Q172 99 171 108Q170 99 162 98Q170 97 171 88"
        fill="currentColor"
      />
      <circle cx="23" cy="70" r="3" fill="#60bdff" />
      <circle cx="155" cy="18" r="3" fill="#779aff" />
    </svg>
  );
}
