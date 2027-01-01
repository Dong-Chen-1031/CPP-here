import { useEffect, useRef, useState } from "react";
import { useAtomValue, type Atom } from "jotai";
import {
    motion,
    useMotionValueEvent,
    useSpring,
    type MotionValue,
} from "motion/react";
import type { Bytes } from "@/service/packages";
import { cn } from "@/lib/utils";

/** Eased progress; `showing` lasts until the bar ends. */
export function useDownloadProgress(bytes: Atom<Bytes>, downloading: boolean) {
    const { loaded, total } = useAtomValue(bytes);
    const fraction = total > 0 ? Math.min(1, loaded / total) : 0;
    // Critically damped: never moves back.
    const eased = useSpring(fraction, {
        stiffness: 300,
        damping: 36,
        restDelta: 0.0005,
    });
    const [percent, setPercent] = useState(() => Math.floor(fraction * 100));
    useEffect(() => {
        // A new download jumps to zero.
        if (fraction < eased.get()) eased.jump(fraction);
        else eased.set(fraction);
    }, [eased, fraction]);
    useMotionValueEvent(eased, "change", (value) =>
        setPercent(Math.floor(Math.min(1, Math.max(0, value)) * 100)),
    );
    const finishing = useRef(false);
    if (downloading) finishing.current = true;
    else if (total === 0 || loaded < total || percent >= 99)
        finishing.current = false;
    const showing = downloading || finishing.current;
    return { eased, percent, loaded, total, showing };
}

export const megabytes = (bytes: number) => (bytes / 1e6).toFixed(1);

export function DownloadFill({
    progress,
    className,
}: {
    progress: MotionValue<number>;
    className?: string;
}) {
    return (
        <motion.div
            aria-hidden
            className={cn("origin-left", className)}
            style={{ scaleX: progress }}
        />
    );
}
