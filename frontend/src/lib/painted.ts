export const loaded = new Promise<void>((resolve) => {
    if (document.readyState === "complete") resolve();
    else addEventListener("load", () => resolve(), { once: true });
});

const firstPaint = () =>
    new Promise<void>((resolve) => {
        new PerformanceObserver((list, observer) => {
            if (!list.getEntriesByName("first-contentful-paint").length) return;
            observer.disconnect();
            resolve();
        }).observe({ type: "paint", buffered: true });
    });

const images = () =>
    Promise.allSettled(
        [...document.images]
            .filter(
                (img) =>
                    img.offsetWidth &&
                    img.getBoundingClientRect().top < innerHeight,
            )
            .map((img) => img.decode()),
    );

async function firstScreen() {
    // Background tabs are not painted.
    if (document.hidden) return loaded;
    await Promise.race([
        firstPaint().then(images),
        loaded.then(() => new Promise((resolve) => setTimeout(resolve, 3000))),
    ]);
    // So far the pictures are only decoded.
    await new Promise(requestAnimationFrame);
    await new Promise((resolve) => setTimeout(resolve));
}

export const painted = firstScreen();
