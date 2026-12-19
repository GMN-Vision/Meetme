'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, FileText, FolderOpen, Globe2, ListVideo, Pause, PencilLine, Play, Subtitles, Video } from 'lucide-react';

const FEATURES = [
  { name: 'Whiteboard & polls', icon: PencilLine, title: 'Turn ideas into a shared plan.', description: 'Sketch together, collect quick votes and make the next step clear to everyone.', points: ['Draw and write on the same board', 'See poll results as people vote'], badge: 'Create together' },
  { name: 'Present files', icon: FolderOpen, title: 'Share it. Show it. Discuss it.', description: 'Bring your slides, documents and media into the meeting so everyone has the same context.', points: ['Preview PDFs, images, video and audio', 'Present your deck, one slide at a time'], badge: 'Keep everyone on the same page' },
  { name: 'Video playlists', icon: ListVideo, title: 'Watch together, in sync.', description: 'Queue up videos and keep the conversation going while everyone watches the same moment.', points: ['Add videos to a shared queue', 'Keep playback in sync across the room'], badge: 'One queue for the whole room' },
  { name: 'Live captions', icon: Subtitles, title: 'Follow the conversation as it happens.', description: 'Turn on subtitles in a meeting to read speech as it is transcribed.', points: ['10 minutes per meeting on Free', 'Saves a transcript for the host'], badge: 'Included on every plan' },
  { name: 'Recordings & notes', icon: Video, title: 'Keep the conversation useful.', description: 'Replay the meeting and revisit the decisions when you need them.', points: ['Save recordings to watch or share later', 'Get AI summaries and action items on Pro'], badge: 'Recording on every plan. AI notes from Pro.' },
];

function Preview({ index }: { index: number }) {
  if (index === 0) return <div className="feature-demo feature-board">
    <div className="feature-demo__bar"><span>Team whiteboard</span><span className="feature-live">3 editing</span></div>
    <div className="feature-board__canvas">
      <span className="feature-sticky">The idea<br /><strong>A simpler welcome</strong></span>
      <span className="feature-sticky">The next step<br /><strong>Build a prototype</strong></span>
      <div className="feature-board__connector">Idea <span>→</span> Plan <span>→</span> Action</div>
    </div>
    <div className="feature-poll"><strong>Ready to move forward?</strong><div><span>Yes</span><span>8 votes</span></div><div className="feature-poll__track"><span /></div></div>
  </div>;
  if (index === 1) return <div className="feature-demo">
    <div className="feature-demo__bar"><span>Meeting files</span><span>Shared with the room</span></div>
    <div className="feature-deck"><span>PRODUCT REVIEW · 01 / 12</span><strong>Good ideas deserve<br />a clear presentation.</strong><div className="feature-deck__bars"><i /><i /><i /><i /></div></div>
    <div className="feature-file"><FileText /><div><strong>Research brief.pdf</strong><span>Ready to preview</span></div><span>PDF</span></div>
    <div className="feature-file"><FolderOpen /><div><strong>Review deck.pptx</strong><span>Presenting to everyone</span></div><span>12 slides</span></div>
  </div>;
  if (index === 2) return <div className="feature-demo">
    <div className="feature-demo__bar"><span>Shared playlist</span><span className="feature-live">Playing in sync</span></div>
    <div className="feature-video"><span className="feature-video__play"><Play fill="currentColor" /></span><strong>Product walkthrough</strong><span>02:18 / 05:40</span><div className="feature-video__progress"><span /></div></div>
    <div className="feature-file"><ListVideo /><div><strong>Design review</strong><span>Up next · 8 min</span></div><span>02</span></div>
    <div className="feature-file"><ListVideo /><div><strong>Team demo</strong><span>In the queue · 4 min</span></div><span>03</span></div>
  </div>;
  if (index === 4) return <div className="feature-demo">
    <div className="feature-demo__bar"><span>After the meeting</span><span>Product sync</span></div>
    <div className="feature-video"><span className="feature-video__play"><Play fill="currentColor" /></span><strong>Your meeting, saved</strong><span>Recording ready to replay</span></div>
    <div className="feature-caption"><span>SUMMARY</span><p>The team agreed to test the new welcome flow before Friday.</p></div>
    <div className="feature-file"><Check /><div><strong>Share the first prototype</strong><span>Alex ? Next action</span></div></div>
  </div>;
  return <div className="feature-demo feature-captions">
    <div className="feature-demo__bar"><span><Subtitles size={18} /> Live transcript</span><span className="feature-live">Listening</span></div>
    <div className="feature-caption"><span>Alex <small>ENGLISH</small></span><p>Let’s turn that idea into a plan before Friday.</p></div>
    <div className="feature-caption"><span>Lucía <small>SPANISH</small></span><p>Perfecto, comparto el primer borrador mañana.</p></div>
    <div className="feature-caption feature-caption--active"><span>Alex <small>ENGLISH</small></span><p>Great. We can review it together.<i /></p></div>
    <div className="feature-caption__footer"><Globe2 size={18} /> Language detected automatically</div>
  </div>;
}

export function FeatureCarousel() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const pointerStart = useRef<{ id: number; x: number; y: number } | null>(null);
  const [{ active, direction }, setSlide] = useState({ active: 0, direction: 1 });
  const [playing, setPlaying] = useState(true);
  const [visible, setVisible] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [interacting, setInteracting] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const count = FEATURES.length;
  const sideCount = Math.floor(count / 2);
  const autoPlay = playing && !reducedMotion && !interacting && !hovering && !focused;

  const step = useCallback((direction: number) => {
    setSlide(({ active }) => ({ active: (active + direction + count) % count, direction }));
  }, [count]);

  function endSwipe() {
    pointerStart.current = null;
    setInteracting(false);
  }

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    const updateMotion = () => { setReducedMotion(motion.matches); };
    updateMotion();
    motion.addEventListener('change', updateMotion);
    const viewport = viewportRef.current!;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { threshold: 0.05 });
    observer.observe(viewport);
    return () => { motion.removeEventListener('change', updateMotion); observer.disconnect(); };
  }, []);

  useEffect(() => {
    if (!autoPlay || !visible) return;
    const timer = window.setInterval(() => { if (!document.hidden) step(1); }, 4500);
    return () => window.clearInterval(timer);
  }, [active, autoPlay, visible, step]);

  return <section id="features" className="feature-section mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-12" aria-labelledby="features-title">
    <p className="feature-eyebrow">Everything your meeting needs</p>
    <h2 id="features-title">More than a video call.</h2>
    <p className="feature-intro">Create, share, watch and follow along. All in the same room.</p>
    <div className="feature-carousel" role="region" aria-roledescription="carousel" aria-label="Meeting features">
      <div
        ref={viewportRef}
        id="feature-slides"
        className="feature-viewport"
        tabIndex={0}
        aria-label="Feature slides. Use left and right arrow keys to browse."
        onPointerEnter={event => { if (event.pointerType === 'mouse') setHovering(true); }}
        onPointerLeave={event => { if (event.pointerType === 'mouse') setHovering(false); }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          pointerStart.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
          event.currentTarget.setPointerCapture(event.pointerId);
          setInteracting(true);
        }}
        onPointerUp={event => {
          const start = pointerStart.current;
          if (!start || start.id !== event.pointerId) return;
          const distance = event.clientX - start.x;
          if (Math.abs(distance) > Math.max(44, Math.abs(event.clientY - start.y))) {
            step(distance < 0 ? 1 : -1);
          }
          endSwipe();
        }}
        onLostPointerCapture={event => {
          if (pointerStart.current?.id === event.pointerId) endSwipe();
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
            event.preventDefault();
            step(event.key === 'ArrowRight' ? 1 : -1);
          }
        }}
      >
        <div className="feature-track">
          {FEATURES.map((feature, index) => {
            const offset = (index - active + sideCount + count) % count - sideCount;
            // The furthest card can wrap while it is outside the viewport.
            const wraps = offset === direction * sideCount;
            return (
              <article
                key={feature.name}
                id={index === 3 ? 'captions' : undefined}
                className="feature-slide"
                data-offset={offset}
                data-wrap={wraps}
                role="group"
                aria-hidden={offset !== 0}
                aria-roledescription="slide"
                aria-label={`${index + 1} of ${count}: ${feature.name}`}
              >
                <div className="feature-copy"><span className="feature-icon"><feature.icon size={28} /></span><p className="feature-eyebrow">{feature.name}</p><h3>{feature.title}</h3><p className="feature-description">{feature.description}</p><ul>{feature.points.map(point => <li key={point}><Check size={19} /><span>{point}</span></li>)}</ul><span className="feature-badge">{feature.badge}</span></div>
                <Preview index={index} />
              </article>
            );
          })}
        </div>
      </div>
      <div className="feature-controls">
        <button type="button" className="feature-playback" onClick={() => setPlaying(value => !value)} aria-label={playing ? 'Pause automatic sliding' : 'Start automatic sliding'}>{playing ? <Pause size={17} /> : <Play size={17} />}<span>{playing ? 'Auto sliding' : 'Paused'}</span></button>
        <span className="feature-counter" aria-live={autoPlay ? 'off' : 'polite'} aria-atomic="true">{String(active + 1).padStart(2, '0')} <span>/ {String(count).padStart(2, '0')}</span><span className="sr-only"> {FEATURES[active].name}</span></span>
        <div className="feature-arrows"><button type="button" onClick={() => step(-1)} aria-label="Previous feature"><ChevronLeft size={22} /></button><button type="button" onClick={() => step(1)} aria-label="Next feature"><ChevronRight size={22} /></button></div>
      </div>
    </div>
  </section>;
}
