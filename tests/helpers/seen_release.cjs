// For full-app scenarios that start after onboarding. Read the loaded release
// so ordinary feature tests don't pin a stale version or skip future startup tests.
module.exports = function seenReleaseFixture() {
    if (window !== window.top) return;
    document.addEventListener('DOMContentLoaded', () => {
        if (typeof oaoReleases !== 'undefined') {
            localStorage.setItem('oao.release.seen', String(oaoReleases[0].version));
        }
    }, { once: true });
};
