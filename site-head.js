        (() => {
            if (!/^(https?:|file:)$/.test(location.protocol)) return;
            const candidates = ['/logo.png', '/Logo', '/logo.webp', '/logo.jpg', '/logo.svg'];
            function setFavicon(img) {
                const link = document.getElementById('leagueFavicon');
                if (!link) return;
                try {
                    // A square PNG data URL works even when the source has no filename extension.
                    const canvas = document.createElement('canvas');
                    canvas.width = canvas.height = 64;
                    const ctx = canvas.getContext('2d');
                    if (!ctx || !img.naturalWidth || !img.naturalHeight) throw new Error('Image unavailable');
                    const scale = Math.min(64 / img.naturalWidth, 64 / img.naturalHeight);
                    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
                    ctx.drawImage(img, (64 - w) / 2, (64 - h) / 2, w, h);
                    const png = canvas.toDataURL('image/png');
                    link.type = 'image/png';
                    link.href = png;
                } catch (_) {
                    link.removeAttribute('type');
                    link.href = img.src;
                }
            }
            function setHeaderLogo(img) {
                const apply = () => {
                    const emblem = document.getElementById('leagueEmblem');
                    const fallback = document.getElementById('leagueEmblemFallback');
                    if (!emblem || !fallback) return;
                    img.className = 'league-emblem-image';
                    img.alt = '';
                    img.setAttribute('aria-hidden', 'true');
                    emblem.appendChild(img);
                    emblem.classList.add('has-custom-logo');
                    fallback.hidden = true;
                };
                if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', apply, {once:true});
                else apply();
            }
            function loadNext(index) {
                if (index >= candidates.length) {
                    const legacy = new Image();
                    legacy.onload = () => setFavicon(legacy);
                    legacy.src = '/favicon.png';
                    return;
                }
                const img = new Image();
                img.onload = () => { setFavicon(img); setHeaderLogo(img); };
                img.onerror = () => loadNext(index + 1);
                img.src = candidates[index];
            }
            loadNext(0);
        })();

        (() => {
            const key = "fc_suu_color_theme_v1";
            const root = document.documentElement;
            const media = window.matchMedia("(prefers-color-scheme: light)");
            let manual = null;
            try { const saved = localStorage.getItem(key); if (saved === "light" || saved === "dark") manual = saved; } catch (_) {}
            function apply(theme) {
                root.dataset.theme = theme;
                root.classList.toggle("dark", theme === "dark");
                const meta = document.querySelector('meta[name="theme-color"]');
                if (meta) meta.content = theme === "dark" ? "#0b1525" : "#f4f7fa";
                const light = theme === "light";
                const label = light ? "Бараан горим (Dark)" : "Цайвар горим (Day)";
                for (const id of ["themeToggle", "adminThemeToggle"]) {
                    const btn = document.getElementById(id);
                    if (!btn) continue;
                    btn.title = label;
                    btn.setAttribute("aria-label", label);
                    btn.setAttribute("aria-pressed", String(light));
                    btn.querySelector(".theme-icon").textContent = light ? "☾" : "☀";
                    btn.querySelector(".theme-label").textContent = light ? "Dark" : "Day";
                }
            }
            const preferred = () => manual || (media.matches ? "light" : "dark");
            apply(preferred());
            window.addEventListener("DOMContentLoaded", () => {
                apply(preferred());
                ["themeToggle", "adminThemeToggle"].forEach(id => document.getElementById(id)?.addEventListener("click", () => {
                    manual = root.dataset.theme === "light" ? "dark" : "light";
                    try { localStorage.setItem(key, manual); } catch (_) {}
                    apply(manual);
                    window.dispatchEvent(new CustomEvent("suu-theme-change",{detail:manual}));
                }));
            });
            const onSystem = () => { if (!manual) apply(preferred()); };
            if (media.addEventListener) media.addEventListener("change", onSystem);
            else if (media.addListener) media.addListener(onSystem);
        })();
