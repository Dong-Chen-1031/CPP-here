// Never cache a pending store: in workerd, an aborted request leaves it pending forever.
const PENDING = "instance = ImmutableDataStore.fromModule()";

/** @returns {import("vite").Plugin} */
export function fixContentHang() {
    return {
        name: "fix-content-hang",
        apply: "serve",
        transform(code) {
            if (!code.includes(PENDING)) return;
            return {
                code: code.replace(
                    PENDING,
                    "return ImmutableDataStore.fromModule().then((store) => (instance = store))",
                ),
                map: null,
            };
        },
    };
}
