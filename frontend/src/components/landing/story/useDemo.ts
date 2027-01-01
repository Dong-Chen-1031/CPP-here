import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type RefObject,
} from "react";
import { load, type Player } from "./player";

export function useDemo(
    url: string,
    initial: number,
    running: boolean,
    root: RefObject<HTMLElement | null>,
    /** Gets --progress, without re-rendering. */
    progress?: RefObject<HTMLElement | null>,
    inARow = false,
) {
    const [at, setAt] = useState({
        scene: initial,
        ended: true,
        looping: false,
    });
    const [demo, setDemo] = useState<Player>();
    const [offline, setOffline] = useState(false);
    const [failed, setFailed] = useState(false);
    const loading = useRef(false);
    /** Whether the player shows what `at` says. */
    const there = useRef(false);

    const go = useCallback(
        (scene: number, ended: boolean, looping = false) => {
            there.current = false;
            setAt({ scene, ended, looping });
            if (loading.current || !root.current) return;
            loading.current = true;
            setFailed(false);
            load(url, root.current, scene).then(setDemo, (error) => {
                console.warn("The demo could not be loaded:", error);
                loading.current = false;
                setFailed(true);
            });
        },
        [url, root],
    );
    const play = useCallback(
        (scene: number, looping?: boolean) => go(scene, false, looping),
        [go],
    );
    const skip = useCallback((scene: number) => go(scene, true), [go]);

    useEffect(() => {
        if (!demo) return;
        return () => {
            demo.destroy();
            // Fast Refresh runs the effects again, with the same player.
            there.current = false;
        };
    }, [demo]);

    useEffect(() => {
        const show = (share: number) =>
            progress?.current?.style.setProperty("--progress", `${share}`);
        if (!demo) return show(0);
        const { scenes } = demo;
        const { start, loop, end } = scenes[at.scene];
        const again = at.looping ? (loop ?? start) : undefined;
        let stopped = false;
        let id = 0;

        function run(player: Player) {
            const after = inARow
                ? scenes[(at.scene + 1) % scenes.length].start
                : undefined;
            const next =
                player.takeEnd < end ? player.takeEnd : (again ?? after);
            if (next !== undefined) player.prepare(next);
            player.play();
            id = requestAnimationFrame(function step() {
                const now = player.time;
                setOffline(now > player.offline);
                show(Math.min((now - start) / (end - start), 1));
                if (now >= end && again === undefined) {
                    player.pause();
                    setAt({ ...at, ended: true });
                } else if (now >= end || now >= player.takeEnd) {
                    // Only fades where the two differ.
                    const to = now >= end ? again! : player.takeEnd;
                    const fade =
                        now >= end ? loop === undefined : player.offline <= to;
                    player
                        .show(to, fade)
                        .then((shown) => shown && !stopped && run(player));
                } else id = requestAnimationFrame(step);
            });
        }

        (async () => {
            if (!there.current) {
                const shown = await demo.show(at.ended ? end : start, true);
                if (!shown) return;
                there.current = true;
                if (stopped) return;
            }
            if (at.ended) {
                show(1);
                setOffline(end > demo.offline);
            } else if (running) run(demo);
        })();
        return () => {
            stopped = true;
            cancelAnimationFrame(id);
            demo.pause();
        };
    }, [demo, at, running, progress, inARow]);

    return {
        scene: at.scene,
        ended: at.ended,
        ready: !!demo,
        failed,
        crop: demo?.scenes[at.scene].crop,
        offline,
        play,
        skip,
    };
}
