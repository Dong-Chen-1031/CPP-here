import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type RefObject,
} from "react";
import {
    motion,
    useInView,
    useMotionValue,
    useMotionValueEvent,
    useScroll,
    useTransform,
} from "motion/react";
import {
    ChevronLeft,
    ChevronRight,
    Pause,
    Play,
    RotateCcw,
    WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { SCENES, type SceneId } from "./scenes";
import { useDemo } from "./useDemo";
import "./replay.css";

export interface Demo {
    url: string;
    first: string;
    last: string;
    width: number;
    height: number;
}

export interface Controls {
    label: string;
    play: string;
    pause: string;
    replay: string;
    previous: string;
    next: string;
    offline: string;
}

const HEADER = 64;
const TOP = 16;
const CONTROLS = 64;

const HERO = -1;
const HOLD_MS = 2200;

const mix = (from: number, to: number, p: number) => from + (to - from) * p;
const clamp = (min: number, n: number, max: number) =>
    Math.min(Math.max(n, min), max);
const easeInOut = (p: number) => p * p * (3 - 2 * p);

function DemoWindow({
    demo,
    ready,
    offline,
    crop,
    root,
}: {
    demo: Demo;
    ready: boolean;
    crop?: { x: number; y: number };
    offline: string | false;
    root: RefObject<HTMLDivElement | null>;
}) {
    const frame = useRef<HTMLDivElement>(null);
    useEffect(() => {
        const el = frame.current;
        if (!el) return;
        const observer = new ResizeObserver(() =>
            el.style.setProperty("--scale", `${el.clientWidth / demo.width}`),
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [demo.width]);
    return (
        <div
            ref={frame}
            className="relative overflow-hidden rounded-xl bg-background contain-layout contain-paint after:absolute after:inset-0 after:z-2 after:rounded-[inherit] after:border after:border-foreground/15"
            // For preload.ts.
            data-recording={demo.url}
            style={{ aspectRatio: `${demo.width} / ${demo.height}` }}
            aria-hidden
            inert
        >
            <picture>
                <source
                    media="(prefers-reduced-motion: reduce), (scripting: none)"
                    srcSet={demo.last}
                />
                <img
                    src={demo.first}
                    alt=""
                    width={demo.width}
                    height={demo.height}
                    // story.astro preloads the first one.
                    loading="lazy"
                    className={cn(
                        "relative z-1 size-full",
                        ready &&
                            "invisible opacity-0 transition-[opacity,visibility] duration-200",
                    )}
                />
            </picture>
            <div
                ref={root}
                className="absolute top-0 left-0 origin-top-left scale-(--scale) *:absolute *:top-0 *:left-0"
                style={{
                    translate:
                        crop &&
                        `calc(var(--scale) * ${-crop.x}px) calc(var(--scale) * ${-crop.y}px)`,
                }}
            />
            {offline && (
                <p className="absolute bottom-4 left-1/2 flex -translate-x-1/2 animate-in items-center gap-2 rounded-full bg-foreground px-3.5 py-1.5 text-sm font-medium whitespace-nowrap text-background shadow-xl duration-300 fade-in slide-in-from-bottom-2">
                    <WifiOff className="size-4" />
                    {offline}
                </p>
            )}
        </div>
    );
}

function PlayButton({
    ended,
    paused,
    labels,
    variant = "outline",
    onClick,
}: {
    ended: boolean;
    paused: boolean;
    labels: Controls;
    variant?: "outline" | "ghost";
    onClick: () => void;
}) {
    const label = paused ? labels.play : ended ? labels.replay : labels.pause;
    return (
        <Button
            variant={variant}
            size="icon"
            className="pointer-events-auto text-muted-foreground"
            aria-label={label}
            title={label}
            onClick={onClick}
        >
            {paused ? <Play /> : ended ? <RotateCcw /> : <Pause />}
        </Button>
    );
}

/** The window that follows the page on wide screens. */
export function StoryStage({
    demo,
    steps,
    controls,
}: {
    demo: Demo;
    steps: Record<SceneId, string>;
    controls: Controls;
}) {
    const track = useRef<HTMLDivElement>(null);
    const frame = useRef<HTMLDivElement>(null);
    const bar = useRef<HTMLDivElement>(null);
    const visible = useInView(frame);
    const [paused, setPaused] = useState(false);
    const [section, setSection] = useState(HERO);
    const root = useRef<HTMLDivElement>(null);
    const { scene, ended, ready, failed, offline, play, skip } = useDemo(
        demo.url,
        0,
        visible && !paused,
        root,
        bar,
        true,
    );

    const { scrollY } = useScroll();
    const layout = useMotionValue({
        start: 0,
        end: 1,
        width: 0,
        height: 0,
        x: 0,
        y: 0,
        scale: 1,
        tops: [] as number[],
        view: 0,
    });
    const progress = useTransform(() => {
        const { start, end } = layout.get();
        return easeInOut(clamp(0, (scrollY.get() - start) / (end - start), 1));
    });
    const at = (from: (l: ReturnType<typeof layout.get>) => [number, number]) =>
        useTransform(() => mix(...from(layout.get()), progress.get()));
    const x = at((l) => [0, l.x]);
    const y = at((l) => [TOP, l.y]);
    const scale = at((l) => [1, l.scale]);
    const barY = at((l) => [
        TOP + l.height + 16,
        l.y + l.height * l.scale + 16,
    ]);
    const barWidth = useTransform(() => {
        const { width, scale } = layout.get();
        return width ? mix(width, width * scale, progress.get()) : "100%";
    });

    const barVisibility = useTransform(() =>
        layout.get().width ? "visible" : "hidden",
    );

    const pick = useCallback(() => {
        const { tops, view } = layout.get();
        const line = window.scrollY + view * 0.4;
        setSection(tops.filter((top) => top <= line).length - 1);
    }, [layout]);

    useEffect(() => {
        const el = track.current;
        const win = frame.current;
        if (!el || !win) return;
        const measure = () => {
            const page = el.offsetWidth;
            // Not shown at this size.
            if (!page) return;
            const view = window.innerHeight;
            const top = el.getBoundingClientRect().top + window.scrollY;
            const width = win.offsetWidth;
            const height = win.offsetHeight;
            // Keep in sync with .story-copy in story.astro.
            const row = Math.min(page - 96, 1360);
            const copy = clamp(288, row * 0.32, 416);
            const room = view - HEADER - CONTROLS;
            const scale = Math.min(
                (row - copy - 64) / width,
                (room - 32) / height,
                1,
            );
            const right = (page + row) / 2 - width * scale;
            const pinned = top - HEADER;
            layout.set({
                start: pinned - view * 0.25,
                end: pinned + view * 0.45,
                width,
                height,
                x: right - (page - width) / 2,
                y: (room - height * scale) / 2,
                scale,
                tops: SCENES.map((id) => {
                    const copy = document.getElementById(id);
                    return copy
                        ? copy.getBoundingClientRect().top + window.scrollY
                        : Infinity;
                }),
                view,
            });
            pick();
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        // Content above can move it too, e.g. when fonts load.
        observer.observe(document.body);
        window.addEventListener("resize", measure);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", measure);
        };
    }, [layout, pick]);

    useMotionValueEvent(scrollY, "change", pick);

    const started = useRef(false);

    const playing = useRef({ scene, paused });
    playing.current = { scene, paused };
    useEffect(() => {
        if (section === HERO) return;
        if (section === playing.current.scene && started.current) return;
        if (playing.current.paused) skip(section);
        else play(section);
    }, [section, play, skip]);

    useEffect(() => {
        if (section !== HERO) started.current = true;
        if (section !== HERO || !ended || paused || !visible) return;
        const next = started.current ? (scene + 1) % SCENES.length : 0;
        const timer = setTimeout(
            () => {
                started.current = true;
                play(next);
            },
            started.current && next === 0 ? HOLD_MS : 0,
        );
        return () => clearTimeout(timer);
    }, [section, ended, paused, visible, scene, play]);

    const go = (index: number) =>
        document.getElementById(SCENES[index])?.scrollIntoView();

    return (
        <div
            ref={track}
            className="story-stage pointer-events-none absolute inset-0"
        >
            <div className="sticky top-16 h-[calc(100svh-4rem)]">
                <motion.div
                    ref={frame}
                    className="story-window absolute left-1/2 origin-top-left will-change-transform"
                    style={{ x, y, scale }}
                >
                    <DemoWindow
                        demo={demo}
                        ready={ready}
                        offline={offline && controls.offline}
                        root={root}
                    />
                </motion.div>
                <motion.div
                    ref={bar}
                    role="group"
                    aria-label={controls.label}
                    className="story-window absolute left-1/2 z-10 flex items-center gap-2"
                    style={{
                        x,
                        y: barY,
                        width: barWidth,
                        visibility: barVisibility,
                    }}
                >
                    <ol className="flex min-w-0 flex-1 gap-1">
                        {SCENES.map((id, i) => (
                            <li key={id} className="min-w-0 flex-1">
                                <a
                                    href={`#${id}`}
                                    aria-current={
                                        i === scene ? "step" : undefined
                                    }
                                    className={cn(
                                        "pointer-events-auto block truncate rounded-sm py-1 text-center text-xs transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                                        i === scene
                                            ? "text-foreground"
                                            : "text-muted-foreground",
                                    )}
                                >
                                    <span className="mb-1.5 block h-0.5 overflow-hidden rounded-full bg-foreground/15">
                                        {i === scene && (
                                            <span className="block size-full origin-left scale-x-(--progress) bg-foreground" />
                                        )}
                                    </span>
                                    {steps[id]}
                                </a>
                            </li>
                        ))}
                    </ol>
                    <Button
                        variant="outline"
                        size="icon"
                        className="pointer-events-auto text-muted-foreground"
                        aria-label={controls.previous}
                        title={controls.previous}
                        disabled={scene === 0}
                        onClick={() => go(scene - 1)}
                    >
                        <ChevronLeft />
                    </Button>
                    <PlayButton
                        ended={ended && section !== HERO}
                        paused={paused || failed}
                        labels={controls}
                        onClick={() => {
                            if (paused || failed) {
                                setPaused(false);
                                if (failed || (ended && section !== HERO))
                                    play(scene);
                            } else if (ended && section !== HERO) play(scene);
                            else setPaused(true);
                        }}
                    />
                    <Button
                        variant="outline"
                        size="icon"
                        className="pointer-events-auto text-muted-foreground"
                        aria-label={controls.next}
                        title={controls.next}
                        disabled={scene === SCENES.length - 1}
                        onClick={() => go(scene + 1)}
                    >
                        <ChevronRight />
                    </Button>
                </motion.div>
            </div>
        </div>
    );
}

export function DemoSlot({
    scene,
    demo,
    controls,
    loop,
}: {
    scene: number;
    demo: Demo;
    controls: Controls;
    loop?: "tile" | "hero";
}) {
    const ref = useRef<HTMLDivElement>(null);
    // Only its top is on the first screen.
    const visible = useInView(ref, { amount: loop === "hero" ? 0.15 : 0.4 });
    const near = useInView(ref, { margin: "400px 0px", once: true });
    const [paused, setPaused] = useState(false);
    const root = useRef<HTMLDivElement>(null);
    const { ended, ready, failed, offline, crop, play } = useDemo(
        demo.url,
        scene,
        visible && !paused,
        root,
    );
    const [looping, setLooping] = useState(false);
    const seen = useRef(false);
    useEffect(() => {
        if (!near || seen.current) return;
        seen.current = true;
        if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        setLooping(!!loop);
        play(scene, !!loop);
    }, [near, scene, play, loop]);

    return (
        <div ref={ref} className={cn(loop === "hero" && "relative")}>
            <div
                className={cn(
                    loop === "hero" &&
                        "max-md:mask-[linear-gradient(black_78%,transparent)]",
                )}
            >
                <DemoWindow
                    demo={demo}
                    ready={ready}
                    offline={offline && controls.offline}
                    crop={crop}
                    root={root}
                />
            </div>
            <div
                className={
                    loop === "tile"
                        ? "absolute top-4 right-4 md:top-6 md:right-6"
                        : loop === "hero"
                          ? "mt-3 flex justify-end max-md:absolute max-md:right-0 max-md:bottom-0"
                          : "mt-3 flex justify-end"
                }
            >
                <PlayButton
                    ended={ended && !loop}
                    paused={paused || failed || (!!loop && ended && !looping)}
                    labels={controls}
                    variant={loop === "tile" ? "ghost" : "outline"}
                    onClick={() => {
                        if (failed) {
                            setPaused(false);
                            play(scene, looping);
                            return;
                        }
                        const replay = ended && (paused || !looping);
                        if (replay) play(scene);
                        setPaused(!replay && !paused);
                    }}
                />
            </div>
        </div>
    );
}
