import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
    Accordion as AccordionPrimitive,
    Tabs as TabsPrimitive,
} from "radix-ui";
import { ArrowUpRightIcon, PlusIcon } from "lucide-react";
import { Accordion, AccordionItem } from "@/components/ui/accordion";

export interface FaqGroup {
    id: string;
    title: string;
    list: {
        id: string;
        question: string;
        answer: string;
        link?: { label: string; href: string };
    }[];
}

/** Everything stays mounted, so that all answers are in the HTML. */
export function Faq({ groups, label }: { groups: FaqGroup[]; label: string }) {
    const [wide, setWide] = useState(false);
    useEffect(() => {
        const query = matchMedia("(width >= 64rem)");
        const update = () => setWide(query.matches);
        update();
        query.addEventListener("change", update);
        return () => query.removeEventListener("change", update);
    }, []);

    const [active, setActive] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const panels = useRef<HTMLDivElement>(null);
    const height = useRef<number>(undefined);
    // useLayoutEffect warns on the server.
    useBrowserLayoutEffect(() => {
        const from = height.current;
        if (from === undefined || !panels.current || !list.current) return;
        height.current = undefined;
        const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
        const topic = list.current.children[active] as HTMLElement;
        list.current.scrollTo({
            left:
                topic.offsetLeft -
                (list.current.clientWidth - topic.offsetWidth) / 2,
            behavior: still ? "instant" : "smooth",
        });
        for (const animation of panels.current.getAnimations())
            animation.cancel();
        if (!still)
            panels.current.animate(
                { height: [`${from}px`, `${panels.current.offsetHeight}px`] },
                { duration: 350, easing: "cubic-bezier(0.32, 0.72, 0, 1)" },
            );
    }, [active]);

    return (
        <TabsPrimitive.Root
            value={groups[active].id}
            onValueChange={(value) => {
                height.current = panels.current?.offsetHeight;
                setActive(groups.findIndex(({ id }) => id === value));
            }}
            orientation={wide ? "vertical" : "horizontal"}
            className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-12"
        >
            <TabsPrimitive.List
                ref={list}
                aria-label={label}
                className="faq-topics relative -mx-6 flex gap-2 overflow-x-auto py-1 pr-12 pl-6 md:-mx-20 md:px-20 lg:sticky lg:top-24 lg:mx-0 lg:flex-col lg:gap-1 lg:self-start lg:overflow-visible lg:p-0 noscript:hidden"
            >
                {groups.map(({ id, title, list }) => (
                    <TabsPrimitive.Trigger
                        key={id}
                        value={id}
                        className="group/topic flex shrink-0 cursor-pointer items-center gap-3 rounded-lg border border-foreground/10 px-4 py-2.5 text-left text-sm whitespace-nowrap text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 data-[state=active]:border-foreground/25 data-[state=active]:bg-foreground/8 data-[state=active]:text-foreground lg:justify-between lg:border-transparent lg:py-3 lg:hover:bg-foreground/4"
                    >
                        {title}
                        <span className="text-xs text-muted-foreground tabular-nums">
                            {list.length}
                        </span>
                    </TabsPrimitive.Trigger>
                ))}
            </TabsPrimitive.List>

            <div
                ref={panels}
                className="relative -mx-6 min-w-0 overflow-clip md:-mx-20 lg:mx-0"
            >
                {groups.map(({ id, title, list }, i) => (
                    <TabsPrimitive.Content
                        key={id}
                        value={id}
                        forceMount
                        tabIndex={-1}
                        data-side={Math.sign(i - active)}
                        className="faq-panel px-6 outline-none md:px-20 lg:px-0 noscript:mb-10"
                    >
                        <h3 className="mb-4 hidden text-lg font-semibold noscript:block">
                            {title}
                        </h3>
                        <Accordion
                            type="single"
                            collapsible
                            defaultValue={list[0].id}
                            className="overflow-hidden rounded-xl border border-foreground/10"
                        >
                            {list.map((item) => (
                                <Question key={item.id} {...item} />
                            ))}
                        </Accordion>
                    </TabsPrimitive.Content>
                ))}
            </div>
        </TabsPrimitive.Root>
    );
}

const useBrowserLayoutEffect =
    typeof window === "undefined" ? useEffect : useLayoutEffect;

function Question({ id, question, answer, link }: FaqGroup["list"][number]) {
    return (
        <AccordionItem
            value={id}
            className="border-foreground/10 transition-colors duration-300 data-[state=open]:bg-foreground/4"
        >
            <AccordionPrimitive.Header asChild>
                <h3>
                    <AccordionPrimitive.Trigger className="group/question flex w-full cursor-pointer items-start justify-between gap-4 px-5 py-4 text-left font-medium transition-colors outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset md:px-6 md:py-5">
                        {question}
                        <PlusIcon className="mt-1 size-4 shrink-0 text-muted-foreground transition-[rotate,color] duration-300 group-hover/question:text-foreground group-data-[state=open]/question:rotate-45 motion-reduce:transition-none noscript:hidden" />
                    </AccordionPrimitive.Trigger>
                </h3>
            </AccordionPrimitive.Header>
            <AccordionPrimitive.Content
                forceMount
                className="faq-answer noscript:visible! noscript:grid-rows-[1fr]!"
            >
                <div className="min-h-0 overflow-hidden">
                    <div className="max-w-prose px-5 pb-5 text-sm leading-relaxed text-muted-foreground md:px-6 md:pb-6 md:text-base md:leading-relaxed">
                        <p>{answer}</p>
                        {link && (
                            <a
                                href={link.href}
                                className="group/link mt-3 inline-flex items-center gap-1.5 rounded-sm text-sm text-foreground underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                            >
                                {link.label}
                                <ArrowUpRightIcon className="size-4 shrink-0 transition-transform group-hover/link:translate-x-0.5 group-hover/link:-translate-y-0.5" />
                            </a>
                        )}
                    </div>
                </div>
            </AccordionPrimitive.Content>
        </AccordionItem>
    );
}
