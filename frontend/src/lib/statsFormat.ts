export type StatFormat = "count" | "bytes";

/** 9215 -> "9,215" */
function formatCount(n: number): string {
    return Math.round(n).toLocaleString("en-US");
}

/** 1509669706 -> "1.41 GB" */
function formatBytes(bytes: number): string {
    const units = ["B", "KB", "MB", "GB", "TB"];
    let unit = 0;
    while (bytes >= 1024 && unit < units.length - 1) {
        bytes /= 1024;
        unit++;
    }
    return `${+bytes.toFixed(bytes < 10 ? 2 : 1)} ${units[unit]}`;
}

export function formatStat(format: StatFormat, n: number | undefined) {
    if (n === undefined) return "-";
    return format === "bytes" ? formatBytes(n) : formatCount(n);
}
