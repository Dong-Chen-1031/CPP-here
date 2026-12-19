export const PRIVACY_MODE_KEY = "privacyMode";
/** In sessionStorage: tells the reloaded page that privacy mode was turned off. */
export const PRIVACY_MODE_LEFT_KEY = "privacyModeLeft";

function readPrivacyMode() {
    try {
        return (
            typeof localStorage !== "undefined" &&
            localStorage.getItem(PRIVACY_MODE_KEY) === "true"
        );
    } catch {
        // Storage blocked (some private windows): the setting cannot be on.
        return false;
    }
}

export const privacyMode = readPrivacyMode();

export function setPrivacyMode(on: boolean) {
    try {
        if (on) localStorage.setItem(PRIVACY_MODE_KEY, "true");
        else {
            localStorage.removeItem(PRIVACY_MODE_KEY);
            try {
                sessionStorage.setItem(PRIVACY_MODE_LEFT_KEY, "true");
            } catch {
                // Only the event is lost.
            }
        }
    } catch (error) {
        console.warn("Could not save the privacy mode setting:", error);
        return false;
    }
    location.reload();
    return true;
}
