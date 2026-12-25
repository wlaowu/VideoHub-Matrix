import { useLayoutEffect, useRef } from 'react';

const formation = [
  [24, 44, 1],
  [80, 29, 0.78],
  [103, 70, 0.92],
  [145, 15, 0.66],
  [176, 88, 0.68],
  [233, 66, 0.52],
];

// Flex the outer feathers behind the shoulder on each stroke. Fold the far wing
// and show more of the tail as the bird turns side-on.
function silhouette(phase: number, effort: number, heading: number) {
  const lift = Math.sin(phase) * effort;
  const tip = Math.sin(phase - 0.72) * effort;
  const span = 20 - 6 * Math.abs(heading) - 3 * tip * tip;
  const wing = (side: number) => {
    const x = side * span - 4 * heading;
    const wrist = -4 - lift * 6;
    const height = -5 - tip * 12;
    return `M0 0 Q${x * 0.46} ${wrist - 3.6} ${x} ${height} Q${x * 0.45} ${wrist + 0.5} 0 2.4Z`;
  };
  const tail = -10 * heading;
  return wing(-1) + wing(1) + `M${tail} 3 Q${tail * 0.25} -2 ${5 * heading} 0 Q0 3 ${tail} 3Z`;
}

function fly(bird: SVGPathElement, time: number, index: number, circling: boolean) {
  const phase = time * (8 + index * 0.31) + index * 2.1;
  const effort = Math.max(0, Math.min(1, 0.65 + Math.sin(time * 1.66 + index * 1.74)));
  const bob = Math.sin(phase - 0.3) * effort * 1.4;
  let x, y, scale, bank, heading;
  if (circling) {
    // Follow a rising thermal above the right ridge. The front arc is closer
    // to the viewer. Stagger arrivals so that the flock never turns in unison.
    const angle = time * 0.51 + index * 0.55 + 0.27 + 0.08 * Math.sin(time + index);
    const depth = Math.sin(angle);
    x = 200 + (128 - index * 6) * Math.cos(angle);
    y = 111 + 60 * depth + 6 * Math.sin(time * 0.83 + index) - index * 2;
    heading = -depth;
    scale = 0.81 + depth * 0.11 - index * 0.035;
    bank = 26 * Math.cos(angle) + 7 * Math.sin(time + index);
  } else {
    const [left, top, size] = formation[index];
    x = left + 5 * Math.sin(time * 1.4 + index);
    y = top + 7 * Math.cos(time * 1.8 + index * 2);
    heading = -0.52 + 0.22 * Math.sin(time * 0.83 + index);
    scale = size;
    bank = 9 * Math.sin(time * 1.6 + index);
  }
  bird.setAttribute('transform', `translate(${x} ${y + bob}) rotate(${bank}) scale(${scale})`);
  bird.setAttribute('d', silhouette(phase, effort, heading));
}

export function LakeBirds({ running }: { running: boolean }) {
  const ridge = useRef<SVGSVGElement>(null);
  const near = useRef<SVGSVGElement>(null);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    const farBirds = ridge.current!.querySelectorAll('path');
    const nearBirds = near.current!.querySelectorAll('path');
    function paint() {
      farBirds.forEach((bird, i) => fly(bird, elapsed.current, i, true));
      nearBirds.forEach((bird, i) => fly(bird, elapsed.current, i, false));
    }
    paint();
    if (!running) return;
    let last = performance.now();
    let frame = requestAnimationFrame(tick);
    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (now - last < 32) return;
      elapsed.current += Math.min(now - last, 200) / 1000;
      last = now;
      paint();
    }
    return () => cancelAnimationFrame(frame);
  }, [running]);

  return (
    <>
      <svg ref={ridge} className="vb-ridge-flight" viewBox="0 0 420 220">
        {[0, 1, 2, 3].map((i) => (
          <path key={i} />
        ))}
      </svg>
      <svg ref={near} className="vb-flight" viewBox="0 0 270 106">
        {formation.map(([x]) => (
          <path key={x} />
        ))}
      </svg>
    </>
  );
}
