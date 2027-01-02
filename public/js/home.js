// --- Event Listeners ---
document.addEventListener('DOMContentLoaded', () => {
    initCTApop();
    loadWorkLinks(); // builds the Amazonian Spot pills, then runs initAmazonLinkToggle()

    // Wire up Slack Button
    const slackText = document.getElementById('slackText');
    if (slackText) slackText.addEventListener('click', handleSlackClick);

    initShowcase();
    const lounge = document.getElementById('lounge-chapters');
    lounge?.addEventListener('showcaseopen', e => window.loadUniversalMemes(e.detail), { once: true });
    lounge?.addEventListener('showcaseopen', ({ detail: dialog }) => {
        const player = dialog.querySelector('#spotify-embed');
        initSpotifyEmbed(player);
        dialog.addEventListener('close', () => player.removeAttribute('src'), { once: true });
    });
    initDiscordModal();
    initSocialShelf();

    // CoinGecko's chart redraws to its width only when the window resizes, not when its block does (narrowed, it ran past
    // the block until something resized the window): its box changing size tells it the same way
    const chart = document.querySelector('gecko-coin-price-chart-widget');
    if (chart) new ResizeObserver(() => dispatchEvent(new Event('resize'))).observe(chart);
});

// ─── AMAZONIAN SPOT WORK LINKS ───
// Pill links, work email, and Slack URL live in RTDB at /config/worklinks
// so they stay out of the public repo. Shape:
// { email, slackUrl, pills: [{ internal, external, internalText, externalText, amzn }] }
let workConfig = null;
function loadWorkLinks() {
    const container = document.getElementById('workLinks');
    if (!container) return;

    fetch('https://doshusweb-default-rtdb.firebaseio.com/config/worklinks.json')
        .then((r) => r.json())
        .then((cfg) => {
            if (!cfg || !Array.isArray(cfg.pills)) return;
            workConfig = cfg;

            const slackText = document.getElementById('slackText');
            if (slackText && cfg.email) slackText.textContent = cfg.email;

            cfg.pills.forEach((pill) => {
                const link = document.createElement('a');
                link.className = 'pillBtn amazon-link' + (pill.amzn ? ' amzn' : '');
                link.dataset.internal = pill.internal;
                link.dataset.external = pill.external;
                link.dataset.internalText = pill.internalText;
                link.dataset.externalText = pill.externalText;
                link.target = '_blank';
                link.addEventListener('click', () => haptic());
                container.appendChild(link);
            });
            initAmazonLinkToggle(); // sets href/text on the fresh pills
            container.dispatchEvent(new Event('load')); // the box grew: the board measures it again, as when a picture arrives
        })
        .catch(() => {
            /* RTDB unreachable — hide the toggle, leave the section text */
            const toggleWrap = document.querySelector('.link-toggle-container');
            if (toggleWrap) { toggleWrap.style.display = 'none'; toggleWrap.dispatchEvent(new Event('load')); } // the board measures the box again
        });
}

function initSocialShelf() {
    const shelf = document.querySelector('.social-container');
    const prev = document.querySelector('.social-prev');
    const next = document.querySelector('.social-next');
    const progress = document.querySelector('#socials .social-progress');
    if (!shelf || !prev || !next || !progress) return;

    // Warm the whole row as it approaches, including icons beyond the horizontal clip.
    const nearby = new IntersectionObserver(([entry]) => {
        if (!entry.isIntersecting) return;
        nearby.disconnect();
        shelf.querySelectorAll('img').forEach((icon) => { icon.loading = 'eager'; });
    }, { rootMargin: '300px 0px' });
    nearby.observe(shelf);

    bindRail(shelf, prev, next, progress);
    // Capture on the original tile so a short press still clicks it. Touch and wheel stay native.
    let dragged = false;
    shelf.addEventListener('dragstart', (event) => event.preventDefault());
    shelf.addEventListener('pointerdown', (event) => {
        dragged = false;
        if (event.pointerType !== 'mouse' || event.button !== 0) return;
        const target = event.target.closest('.social-item') ?? shelf;
        const start = shelf.scrollLeft;
        target.setPointerCapture(event.pointerId);
        function pan(move) {
            if (move.pointerId !== event.pointerId) return;
            const dx = move.clientX - event.clientX;
            if (!dragged && Math.abs(dx) < 6) return;
            dragged = true;
            shelf.classList.add('is-panning');
            shelf.scrollLeft = start - dx;
        }
        target.addEventListener('pointermove', pan);
        target.addEventListener('lostpointercapture', () => {
            target.removeEventListener('pointermove', pan);
            shelf.classList.remove('is-panning');
        }, { once: true });
    });
    shelf.addEventListener('click', (event) => {
        if (!dragged || !event.detail) return;
        event.preventDefault();
        event.stopPropagation();
    }, true);
}

function bindRail(shelf, prev, next, progress, step = direction => shelf.scrollBy({ left: direction * shelf.clientWidth })) {
    function updateEnds() {
        const atStart = shelf.scrollLeft <= 1;
        const atEnd = shelf.scrollLeft + shelf.clientWidth >= shelf.scrollWidth - 1;
        // Keep keyboard focus on the shelf when its focused arrow disappears.
        if ((atStart && prev.matches(':focus-visible')) || (atEnd && next.matches(':focus-visible'))) {
            const edge = atStart ? shelf.firstElementChild : shelf.lastElementChild;
            (edge?.tabIndex >= 0 ? edge : shelf).focus({ preventScroll: true });
        }
        progress.hidden = atStart && atEnd;
        progress.value = atStart ? 0 : atEnd ? 1 : shelf.scrollLeft / (shelf.scrollWidth - shelf.clientWidth);
        prev.disabled = atStart;
        next.disabled = atEnd;
    }
    prev.addEventListener('click', () => step(-1));
    next.addEventListener('click', () => step(1));
    shelf.addEventListener('scroll', updateEnds);
    new ResizeObserver(updateEnds).observe(shelf);
    updateEnds();
}

// One shell; the opener supplies its chapter template, accent and optional destination.
function initShowcase() {
    const dialog = document.querySelector('dialog.showcase');
    if (!dialog?.showModal) return;
    const track = dialog.querySelector('.showcase-track');
    const full = dialog.querySelector('header a');
    const back = dialog.querySelector('header button');
    const [prev, next] = dialog.querySelectorAll('nav button');
    // A swipe or wheel can rest between chapters. Advance to the next boundary in that direction.
    const step = direction => {
        const width = track.clientWidth;
        const index = (track.scrollLeft + direction * 1.5) / width;
        track.scrollTo({ left: width * (direction > 0 ? Math.ceil(index) : Math.floor(index)) });
    };
    bindRail(track, prev, next, dialog.querySelector('progress'), step);
    // Keep visited media connected while another section is open: a late Video.js load
    // skips detached players. Unvisited templates stay inert.
    const parked = new Map();
    let current, snap;
    document.querySelectorAll('[data-showcase]').forEach(opener => {
        const chapters = document.getElementById(opener.dataset.showcase);
        if (!(chapters instanceof HTMLTemplateElement)) return;
        opener.addEventListener('click', e => {
            if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey ||
                document.documentElement.hasAttribute('data-board-edit') || dialog.open) return;
            e.preventDefault();
            const top = scrollY, left = scrollX;
            if (current !== chapters) {
                if (current) parked.get(current).append(...track.children);
                if (!parked.has(chapters)) {
                    const holder = document.createElement('div');
                    holder.hidden = true;
                    chapters.after(holder);
                    parked.set(chapters, holder);
                    track.replaceChildren(chapters.content);
                } else track.replaceChildren(...parked.get(chapters).children);
                current = chapters;
            }
            dialog.setAttribute('aria-label', chapters.dataset.title);
            dialog.style.setProperty('--accent', getComputedStyle(opener).getPropertyValue('--accent'));
            full.hidden = !opener.hasAttribute('href');
            if (full.hidden) full.removeAttribute('href');
            else full.href = opener.href;
            dialog.showModal();
            track.scrollTo({ left: 0, behavior: 'instant' });
            for (const chapter of track.children) chapter.scrollTop = 0;
            chapters.dispatchEvent(new CustomEvent('showcaseopen', { detail: dialog }));
            dialog.addEventListener('close', () => {
                opener.focus({ preventScroll: true });
                window.scrollTo({ top, left, behavior: 'instant' });
            }, { once: true });
        });
    });
    back.addEventListener('click', () => dialog.close());
    dialog.addEventListener('keydown', e => {
        if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey ||
            e.target.closest('input, textarea, select, [contenteditable], [role="slider"], video')) return;
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        step(e.key === 'ArrowLeft' ? -1 : 1);
    });
    track.addEventListener('wheel', e => {
        if (!e.cancelable || e.defaultPrevented || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey ||
            !e.deltaY || e.deltaX || e.target.closest('a, button, iframe, embed, object, input, textarea, select, video, audio, [contenteditable], [role="button"], [role="slider"]')) return;
        for (let node = e.target; node !== track; node = node.parentElement) {
            if (node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY)) return;
        }
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? track.clientWidth : 1;
        e.preventDefault();
        // Proximity snap otherwise swallows small wheel ticks before they accumulate.
        track.classList.add('is-panning');
        track.scrollLeft += e.deltaY * unit;
        clearTimeout(snap);
        snap = setTimeout(() => track.classList.remove('is-panning'), 160);
    }, { passive: false });
}

// ─── DISCORD WIDGET MODAL ───
// Socials Discord button opens a popup (a <dialog>, opened by main.js) with the embedded server
// widget (custom-styled, populated by main.js on first open — no requests to Discord for visitors
// who never click) and a click-to-copy username chip.
function initDiscordModal() {
    const openBtn = document.getElementById('discordSocial');
    const modal = document.getElementById('discordPopup');
    const copyBtn = document.getElementById('copyDiscordUser');

    if (!openBtn || !modal) return;

    openBtn.addEventListener('click', () => window.populateDiscordWidget(modal.querySelector('.discord-widget')));

    // Click-to-copy username chip
    if (copyBtn) {
        const label = document.getElementById('discordUserText');
        const username = copyBtn.dataset.username;
        let resetTimer = null;

        copyBtn.addEventListener('click', async function() {
            haptic();
            try {
                await navigator.clipboard.writeText(username);
                copyBtn.classList.add('copied');
                label.textContent = 'copied! ✓';
                clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    copyBtn.classList.remove('copied');
                    label.textContent = username;
                }, 1600);
            } catch {
                // Clipboard API blocked (http, permissions) — let them copy manually
                window.prompt('Copy my Discord username:', username);
            }
        });
    }
}

// --- Feature Functions Below ---
function initSpotifyEmbed(iframe) {
    const playlistIds = [
        '7oanTkXtuVwcAUx882IQqD', '1lHiEucVsKf04tip7VetOo', '0s3TtgkY01p1L8PRqUggVV',
        '1YnNTk8GPvXPDJdzktSwwJ', '6BIUohSTfEaLfuFlWvtAVd', '1Z5J2B3Y218mcndyLLLOCN',
        '4BCpeg24zmnImrDSEVfEm0', '0dtsgsCgovlqVMCf5DNraj', '1BC12paN2yVqj81zHzB2B1',
        '2HrlpE0Cu2fXDubcHaBpsF'
    ];
    if (iframe) {
        const selectedId = playlistIds[Math.floor(Math.random() * playlistIds.length)];
        iframe.src = `https://open.spotify.com/embed/playlist/${selectedId}`;
    }
}

// CTA Popup Box - "What's the move?" (a <dialog>, opened by main.js): each button closes it and
// glides to its section
function initCTApop() {
    const modal = document.getElementById('ctaPopup');
    if (!modal) return;

    modal.querySelectorAll('.ctaPopup-btn').forEach(button => {
        button.addEventListener('click', function() {
            haptic();
            const targetSection = document.getElementById(this.dataset.target);
            if (!targetSection) return;
            modal.close();
            // Focus goes where the page glides (a keyboard's next Tab carries on from there, a screen reader reads it), not
            // back to Let's Vibe, which would throw the page back up
            targetSection.tabIndex = -1;
            targetSection.addEventListener('blur', () => targetSection.removeAttribute('tabindex'), { once: true });
            targetSection.focus({ preventScroll: true });
            targetSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    });
}

// Reveal Slack Handle / Launch Slack
let slackRevealed = false;
function handleSlackClick() {
    haptic();
    const slackText = document.getElementById('slackText');
    if (!workConfig || !workConfig.email) return; // config not loaded — stay blurred

    if (!slackRevealed) {
        // First click: Remove the blur to reveal the handle
        slackText.classList.remove('email-hidden');
        slackText.classList.add('email-revealed');
        slackRevealed = true;
    } else if (workConfig.slackUrl) {
        // Second click: Execute the redirect to Slack
        window.open(workConfig.slackUrl, '_blank', 'noopener,noreferrer');
    }
}

// Amazon Link Toggle - Switch between internal and external links
function initAmazonLinkToggle() {
    const toggle = document.getElementById('linkToggle');
    const toggleText = document.getElementById('toggleText');
    const amazonLinks = document.querySelectorAll('.amazon-link');
  
    if (!toggle || !toggleText || amazonLinks.length === 0) return;
  
    // Load saved preference or default to false (internal links)
    toggle.checked = store.get('amazonLinkPreference') === 'true';
  
    // Function to update all links
    function updateLinks() {
        const isExternal = toggle.checked;

        amazonLinks.forEach(link => {
            const internalUrl = link.getAttribute('data-internal');
            const externalUrl = link.getAttribute('data-external');
            const internalText = link.getAttribute('data-internal-text');
            const externalText = link.getAttribute('data-external-text');

            if (isExternal) {
                // Switch to external links
                link.href = externalUrl;
                link.textContent = externalText;
                link.setAttribute('target', '_blank');
                link.setAttribute('rel', 'noopener noreferrer');
                toggleText.textContent = 'External Links';
            } else {
                // Switch to internal links
                link.href = internalUrl;
                link.textContent = internalText;

                if (!internalUrl.startsWith('http')) {
                    link.removeAttribute('target');
                    link.removeAttribute('rel');
                }
                toggleText.textContent = 'Internal Links';
            }
        });
    }
    
    updateLinks();
  
    // Toggle function
    toggle.addEventListener('change', function() {
        haptic();
        updateLinks();
  
        // Save preference to localStorage
        store.set('amazonLinkPreference', this.checked);
  
        // Visual feedback
        toggleText.style.transform = 'scale(1.1)';
        setTimeout(() => {
            toggleText.style.transform = 'scale(1)';
        }, 200);
    });
}