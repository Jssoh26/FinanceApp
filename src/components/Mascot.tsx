'use client';
/**
 * Hazel, StashIt's squirrel companion.
 *
 * One hand-drawn inline SVG that stays the same character in every mood; only the pose, face
 * and a small prop change. Motion is plain CSS (transform and opacity only, see globals.css
 * "Mascot"), so there is no animation library, no layout shift (the box is a fixed size) and
 * nothing runs while Hazel is off screen. Reduced-motion users see the resting pose of each mood.
 */
import { createContext, useContext, useEffect, useId, useRef, useState } from 'react';

export type MascotMood =
  /** Default: relaxed, idles (breathes, blinks, tail sways). */
  | 'happy'
  /** Greeting: waves a few times, then keeps the paw up. */
  | 'wave'
  /** Celebration: hops with sparkles. For goals reached and milestones. */
  | 'cheer'
  /** Working something out: paw on chin, thought dots. For reading a receipt or reviewing spending. */
  | 'thinking'
  /** Content and unhurried, eyes softly closed. */
  | 'calm'
  /** Gentle encouragement: nods and lifts the acorn. For "you're getting there", never for blame. */
  | 'encourage';

const MascotEnabled = createContext(true);

/** Lets the signed-in user's "Show Hazel" preference reach every mascot without prop drilling. */
export function MascotPreference({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  return <MascotEnabled.Provider value={enabled}>{children}</MascotEnabled.Provider>;
}

export function useMascotEnabled() {
  return useContext(MascotEnabled);
}

const C = {
  furTop: '#E5975D',
  furBottom: '#C7682F',
  furDeep: '#A9592B',
  furArm: '#D98049',
  tailTop: '#DC8848',
  tailBottom: '#A65227',
  tailLight: '#F6BE8C',
  cream: '#FFF1DE',
  earInner: '#F2A892',
  ink: '#2B1B11',
  blush: '#F2806F',
  scarf: '#12A57A',
  scarfShade: '#0C8160',
  capGold: '#F4A940',
  capLine: '#C57C12',
  nut: '#E9B271',
  nutLine: '#B97A33',
  stem: '#7A4E2D',
  mouth: '#7C2F26',
  tongue: '#F07A6E',
  heart: '#EF6B67',
};

/** A raised arm from the shoulder to the paw, outlined so it reads in front of the tail. */
function Arm({ d, paw }: { d: string; paw: [number, number] }) {
  return (
    <>
      <path d={d} stroke={C.furDeep} strokeWidth="9.6" strokeLinecap="round" fill="none" />
      <circle cx={paw[0]} cy={paw[1]} r="6.1" fill={C.furDeep} />
      <path d={d} stroke={C.furArm} strokeWidth="7" strokeLinecap="round" fill="none" />
      <circle cx={paw[0]} cy={paw[1]} r="4.9" fill={C.furArm} />
    </>
  );
}

/** A four-pointed sparkle centred on (x, y). */
const sparkle = (x: number, y: number, r: number) => `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`;

function Acorn({ x, y, scale = 1 }: { x: number; y: number; scale?: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <path d="M-6.4 0H6.4C6.4 6.6 3.6 10.8 0 12.2C-3.6 10.8-6.4 6.6-6.4 0Z" fill={C.nut} stroke={C.nutLine} strokeWidth="1" />
      <path d="M-2.6 2.2C-2.6 5.6-1.6 7.6 0 9" stroke="#fff" strokeOpacity=".45" strokeWidth="1.4" strokeLinecap="round" fill="none" />
      <path d="M-7.6 0.4C-7.6-3.4-4.2-6 0-6C4.2-6 7.6-3.4 7.6 0.4Z" fill={C.capGold} />
      <path d="M-5.2-2H5.2" stroke={C.capLine} strokeWidth="1.1" strokeLinecap="round" opacity=".7" />
      <path d="M0-6C0-8 1-9 2.8-9.4" stroke={C.stem} strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </g>
  );
}

function Ear() {
  return (
    <>
      <path d="M29 41C23.5 31 24.5 18 31 11.5C38.5 15.5 42.5 26 41.5 37Z" fill={C.furBottom} />
      <path d="M31.4 12.6C28.4 8.6 29 3.8 32.2 0.6C33.4 4.6 36.6 7.6 35.6 12.8Z" fill={C.furDeep} />
      <path d="M32 35C28.8 27.6 29.6 20.4 33 16.2C37 20.4 39 27 38.2 33Z" fill={C.earInner} />
    </>
  );
}

const Eyes = {
  open: (
    <>
      <ellipse cx="39.5" cy="48" rx="4.5" ry="5.5" fill={C.ink} />
      <ellipse cx="60.5" cy="48" rx="4.5" ry="5.5" fill={C.ink} />
      <circle cx="41.1" cy="45.7" r="1.8" fill="#fff" />
      <circle cx="62.1" cy="45.7" r="1.8" fill="#fff" />
      <circle cx="38.2" cy="50.4" r=".85" fill="#fff" />
      <circle cx="59.2" cy="50.4" r=".85" fill="#fff" />
    </>
  ),
  smiling: (
    <g stroke={C.ink} strokeWidth="2.6" strokeLinecap="round" fill="none">
      <path d="M35 49.5Q39.5 43.5 44 49.5" />
      <path d="M56 49.5Q60.5 43.5 65 49.5" />
    </g>
  ),
  resting: (
    <g stroke={C.ink} strokeWidth="2.4" strokeLinecap="round" fill="none">
      <path d="M35 47Q39.5 51.8 44 47" />
      <path d="M56 47Q60.5 51.8 65 47" />
    </g>
  ),
};

const Mouths = {
  smile: <path d="M50 60.2V62.3M45.4 61.8Q47.8 64.9 50 62.3Q52.2 64.9 54.6 61.8" stroke={C.ink} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
  open: (
    <>
      <path d="M50 60.2V62.2" stroke={C.ink} strokeWidth="1.7" strokeLinecap="round" />
      <path d="M44.6 62.2Q50 63.8 55.4 62.2Q54.6 69.6 50 69.8Q45.4 69.6 44.6 62.2Z" fill={C.mouth} stroke={C.ink} strokeWidth="1.3" strokeLinejoin="round" />
      <path d="M46.9 67.6Q50 65.4 53.1 67.6Q51.8 69.6 50 69.7Q48.2 69.6 46.9 67.6Z" fill={C.tongue} />
    </>
  ),
  hmm: <path d="M50 60.2V62.2M47.6 64.4Q50.4 62.6 53.2 64.6" stroke={C.ink} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" fill="none" />,
};

/** Hazel the squirrel. Decorative by default; pass `label` when the picture carries meaning. */
export function Mascot({
  size = 96,
  mood = 'happy',
  label,
  animate = true,
  busy = false,
  className,
}: {
  size?: number;
  mood?: MascotMood;
  label?: string;
  /** Idle and mood animations. Off gives a still drawing (motion settings are honoured either way). */
  animate?: boolean;
  /** With `thinking`: keep the thought dots going while work is in progress (otherwise they settle). */
  busy?: boolean;
  className?: string;
}) {
  const id = useId().replace(/:/g, '');
  const ref = useRef<SVGSVGElement>(null);
  const [poke, setPoke] = useState(0);

  // Pause every animation while Hazel is scrolled out of view.
  useEffect(() => {
    const el = ref.current;
    if (!animate || !el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) el.removeAttribute('data-off');
      else el.setAttribute('data-off', '');
    });
    io.observe(el);
    return () => io.disconnect();
  }, [animate]);

  const eyes = mood === 'cheer' ? Eyes.smiling : mood === 'calm' ? Eyes.resting : Eyes.open;
  const mouth = mood === 'cheer' ? Mouths.open : mood === 'thinking' ? Mouths.hmm : Mouths.smile;
  // The thinking head tilts towards the paw on its chin.
  const headPose = mood === 'thinking' ? 'rotate(-6 50 74)' : undefined;
  const holdsAcorn = mood === 'happy' || mood === 'calm' || mood === 'wave' || mood === 'thinking';

  return (
    <svg
      ref={ref}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      className={`mascot mood-${mood}${animate ? ' m-live' : ''}${busy ? ' m-busy' : ''}${className ? ` ${className}` : ''}`}
      onPointerDown={animate ? () => setPoke((n) => n + 1) : undefined}
    >
      <defs>
        <linearGradient id={`hf${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.furTop} />
          <stop offset="1" stopColor={C.furBottom} />
        </linearGradient>
        <linearGradient id={`ht${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={C.tailTop} />
          <stop offset="1" stopColor={C.tailBottom} />
        </linearGradient>
      </defs>
      {/* key: a tap replays the little hop by remounting the drawing */}
      <g className={poke ? 'm-hopper m-poke' : 'm-hopper'} key={poke}>
        <g className="m-tail">
          <path
            d="M57 106C80 111 104 100 108.5 78C112.5 58 100.5 48 103.5 34C106.5 20 98 9.5 86 10.5C75.5 11.5 71.5 21 78 27C84 32.5 88 40 84 52C80 64 72 72 74 84C76 94 70 102 57 106Z"
            fill={`url(#ht${id})`}
          />
          <path d="M79 98C95 90 102.5 76 100.5 62C98.5 50 93.5 42 95.5 30C96.6 24 93 19.5 88 19" stroke={C.tailLight} strokeWidth="4.5" strokeLinecap="round" fill="none" opacity=".55" />
          <path d="M104.5 44Q101.5 48 103 53M108 66Q104.6 70 105.6 75M92.5 16.5Q88.6 17.4 87 20.6" stroke={C.tailTop} strokeWidth="2" strokeLinecap="round" fill="none" opacity=".9" />
          <path d="M76 86C76.5 79 79.5 72 83 64" stroke={C.tailBottom} strokeWidth="3" strokeLinecap="round" fill="none" opacity=".35" />
        </g>

        <g className="m-body">
          <path d="M28 104C24 88 32 72 50 71C68 72 76 88 72 104C66 110.5 34 110.5 28 104Z" fill={`url(#hf${id})`} />
          <path d="M38 100.5C36 90 41 81 50 81C59 81 64 90 62 100.5C58 104.5 42 104.5 38 100.5Z" fill={C.cream} />
          <ellipse cx="38" cy="106.6" rx="9" ry="4.4" fill={C.furDeep} />
          <ellipse cx="62" cy="106.6" rx="9" ry="4.4" fill={C.furDeep} />
        </g>

        <g className="m-upper">
          <g transform={headPose}>
            <g className="m-head">
              <g className="m-ear-l">
                <Ear />
              </g>
              <g className="m-ear-r">
                <g transform="translate(100 0) scale(-1 1)">
                  <Ear />
                </g>
              </g>
              <path d="M23 52C23 35 35 26 50 26C65 26 77 35 77 52C77 66 65 75 50 75C35 75 23 66 23 52Z" fill={`url(#hf${id})`} />
              <path d="M25.5 55.5L19 59.5L25 61.5L21 66.5L29.5 65Z" fill={C.furBottom} />
              <path d="M74.5 55.5L81 59.5L75 61.5L79 66.5L70.5 65Z" fill={C.furBottom} />
              <path d="M44 31.5Q50 28.2 56 31.5" stroke={C.furTop} strokeWidth="2.4" strokeLinecap="round" fill="none" opacity=".9" />
              <ellipse cx="50" cy="62.2" rx="12.4" ry="9.2" fill={C.cream} />
              <ellipse cx="31.2" cy="59" rx="4.6" ry="2.8" fill={C.blush} opacity=".5" />
              <ellipse cx="68.8" cy="59" rx="4.6" ry="2.8" fill={C.blush} opacity=".5" />
              <g className="m-eyes">
                <g className="m-look">{eyes}</g>
              </g>
              {mood === 'encourage' && (
                <g stroke={C.furDeep} strokeWidth="1.9" strokeLinecap="round" fill="none">
                  <path d="M35 39.6Q39 37.4 43 38.8" />
                  <path d="M57 38.8Q61 37.4 65 39.6" />
                </g>
              )}
              {mood === 'thinking' && (
                <g stroke={C.furDeep} strokeWidth="1.9" strokeLinecap="round" fill="none">
                  <path d="M35 40Q39 38.4 43 39.6" />
                  <path d="M57 37.2Q61 35 65 36.6" />
                </g>
              )}
              <path d="M47.2 57.2Q50 55.5 52.8 57.2Q52.2 59.7 50 60.3Q47.8 59.7 47.2 57.2Z" fill={C.ink} />
              {mouth}
            </g>
          </g>

          {/* scarf in the brand green */}
          <path d="M31 72Q50 82 69 72L70.5 77.6Q50 88.4 29.5 77.6Z" fill={C.scarf} />
          <path d="M30.2 75.4Q50 85.6 69.8 75.4L70.5 77.6Q50 88.4 29.5 77.6Z" fill={C.scarfShade} opacity=".6" />
          <path d="M34.6 77.4L28.2 89.6L34.2 88.8L37.4 79.4Z" fill={C.scarf} />
          <path d="M37.4 77.8L35.6 91.2L40.6 87.6L39.8 79.4Z" fill={C.scarfShade} />
          <circle cx="37" cy="78.6" r="3.4" fill={C.scarf} />

          {/* paws and props */}
          {holdsAcorn && <Acorn x={50} y={90.5} />}
          {(mood === 'happy' || mood === 'calm') && (
            <>
              <ellipse cx="42.6" cy="92.4" rx="4.6" ry="3.9" fill={C.furBottom} />
              <ellipse cx="57.4" cy="92.4" rx="4.6" ry="3.9" fill={C.furBottom} />
            </>
          )}
          {(mood === 'wave' || mood === 'thinking' || mood === 'encourage') && <ellipse cx="42.6" cy="92.4" rx="4.6" ry="3.9" fill={C.furBottom} />}
          {mood === 'wave' && (
            <g className="m-wave">
              <Arm d="M66 85C72 79 76 71 77 63" paw={[77.4, 60.6]} />
              <path d="M75.6 57.6v2.2M79 57.6v2.2" stroke={C.furDeep} strokeWidth="1.1" strokeLinecap="round" />
            </g>
          )}
          {mood === 'cheer' && (
            <>
              <g className="m-arm-l">
                <Arm d="M34 85C28 79 24 71 23 63" paw={[22.6, 60.6]} />
              </g>
              <g className="m-arm-r">
                <Arm d="M66 85C72 79 76 71 77 63" paw={[77.4, 60.6]} />
              </g>
            </>
          )}
          {mood === 'thinking' && (
            <>
              <Arm d="M66 88C71 82 70 76 63.5 72.5" paw={[60.8, 71]} />
            </>
          )}
          {mood === 'encourage' && (
            <g className="m-lift">
              <Arm d="M66 85C73 80 77 72 78 64" paw={[78.2, 61.4]} />
              <Acorn x={78.4} y={51.6} scale={0.9} />
              <circle cx="74.6" cy="57.4" r="2.6" fill={C.furArm} stroke={C.furDeep} strokeWidth="1.1" />
            </g>
          )}
        </g>

        {mood === 'cheer' && (
          <g className="m-sparks">
            <path className="m-spark" d={sparkle(14, 30, 7)} fill={C.capGold} />
            <path className="m-spark" d={sparkle(102, 6, 5)} fill={C.scarf} />
            <path className="m-spark" d={sparkle(8, 60, 3.6)} fill={C.scarf} />
            <path className="m-spark" d={sparkle(30, 6, 3.4)} fill={C.capGold} />
          </g>
        )}
        {mood === 'thinking' && (
          <g fill="var(--surface, #fff)" stroke={C.furDeep} strokeWidth="1.6">
            <circle className="m-dot" cx="18" cy="31" r="2.4" />
            <circle className="m-dot" cx="11" cy="21" r="3.3" />
            <circle className="m-dot" cx="5.5" cy="9" r="4.3" />
          </g>
        )}
        {mood === 'encourage' && <path className="m-heart" d="M16 34.5C9 29.6 6.4 26.6 6.4 23.4C6.4 20.8 8.4 19 10.8 19C12.8 19 14.4 20.2 16 22C17.6 20.2 19.2 19 21.2 19C23.6 19 25.6 20.8 25.6 23.4C25.6 26.6 23 29.6 16 34.5Z" fill={C.heart} />}
      </g>
    </svg>
  );
}

/** Hazel with a speech bubble. Falls back to a plain note when the user has switched Hazel off. */
export function MascotTip({ children, mood = 'happy', size = 56, show }: { children: React.ReactNode; mood?: MascotMood; size?: number; show?: boolean }) {
  const enabled = useMascotEnabled();
  if (!(show ?? enabled)) return <div className="alert info">{children}</div>;
  return (
    <div className="mascot-bubble">
      <Mascot size={size} mood={mood} />
      <div className="bubble small">{children}</div>
    </div>
  );
}
