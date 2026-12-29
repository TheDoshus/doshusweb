// Opt-in Google Analytics for pages that load this after main.js. No Google request before consent.
(() => {
    if (location.pathname.startsWith('/amazon/')) return;
    const footer = document.querySelector('.sticky-footer') ?? document.createElement('footer');
    if (!footer.isConnected) {
        footer.className = 'measure-footer';
        const copyright = document.createElement('span');
        copyright.className = 'footer-copyright';
        copyright.textContent = '© 2026 Doshus.NET';
        footer.append(copyright);
        document.body.append(footer);
    }

    const key = 'doshus-measure';
    const id = 'G-KQ1RGHNMZG';
    const disabled = 'ga-disable-' + id;
    const gpc = () => navigator.globalPrivacyControl === true;
    let requested = false;

    function syncTag() {
        const choice = store.get(key);
        const locked = gpc();
        const allowed = !locked && choice === 'yes';
        window[disabled] = !allowed;
        if (!allowed) {
            if (!locked && choice !== 'no') return;
            // Only a decline or GPC clears this property's first-party root cookies.
            const siteHost = location.hostname === 'doshus.net' || location.hostname.endsWith('.doshus.net');
            for (const name of ['_ga', '_ga_' + id.slice(2)]) {
                const expire = name + '=; Max-Age=0; Path=/';
                document.cookie = expire;
                if (siteHost) document.cookie = expire + '; Domain=doshus.net';
            }
            return;
        }
        if (requested) return;
        requested = true;
        window.gtag = function () { (window.dataLayer ??= []).push(arguments); };
        window.gtag('js', new Date());
        window.gtag('config', id, { allow_google_signals: false, allow_ad_personalization_signals: false });
        const script = document.createElement('script');
        script.async = true;
        script.src = 'https://www.googletagmanager.com/gtag/js?id=' + id;
        document.head.append(script);
    }

    function button(label) {
        const el = document.createElement('button');
        el.type = 'button';
        el.textContent = label;
        return el;
    }

    const settings = button('Privacy');
    settings.className = 'measure-settings';
    const dock = document.createElement('section');
    dock.id = 'analytics-settings';
    dock.className = 'measure-dock glass-dock';
    dock.setAttribute('role', 'dialog');
    dock.setAttribute('aria-labelledby', 'analytics-title');
    dock.setAttribute('aria-describedby', 'analytics-summary');
    settings.setAttribute('aria-haspopup', 'dialog');
    settings.setAttribute('aria-controls', dock.id);
    const header = document.createElement('header');
    const title = document.createElement('strong');
    title.id = 'analytics-title';
    title.textContent = 'Privacy & Analytics';
    const close = button('');
    close.append(window.createMemeIcon('measure-cross', ['M6 6 18 18 M18 6 6 18']));
    close.className = 'glass-tile';
    close.setAttribute('aria-label', 'Close');
    header.append(title, close);
    const copy = document.createElement('p');
    copy.id = 'analytics-summary';
    const details = document.createElement('small');
    details.textContent = 'Board layouts use localStorage. Spotify, CoinGecko and Discord embeds may connect separately.';
    const actions = document.createElement('div');
    actions.className = 'measure-actions glass-controls';
    const allow = button('Allow');
    allow.className = 'measure-allow';
    const decline = button('No thanks');
    actions.append(allow, decline);
    dock.append(header, copy, details, actions);
    const credit = document.createElement('span');
    credit.className = 'measure-credit';
    const copyright = footer.querySelector('.footer-copyright');
    footer.prepend(credit);
    credit.append(copyright, settings, dock);

    function setOpen(open) {
        dock.inert = !open;
        settings.setAttribute('aria-expanded', String(open));
    }

    function show(open, expanded = false) {
        const choice = store.get(key);
        const on = choice === 'yes';
        const locked = gpc();
        copy.textContent = locked ? 'Global Privacy Control detected — analytics stays off.' :
            on ? 'Google Analytics is on.' : choice === 'no' ? 'Google Analytics is off.' : 'Allow Google Analytics to count visits using cookies?';
        allow.hidden = locked || on;
        decline.hidden = locked;
        decline.textContent = on ? 'Turn off' : 'No thanks';
        actions.hidden = locked;
        details.hidden = !expanded;
        setOpen(open);
    }

    function dismiss() {
        setOpen(false);
        settings.focus({ preventScroll: true });
    }

    function choose(choice) {
        if (!gpc()) store.set(key, choice);
        syncTag();
        dismiss();
    }

    settings.addEventListener('click', () => {
        if (!dock.inert && !details.hidden) return dismiss();
        show(true, true);
        close.focus({ preventScroll: true });
    });
    close.addEventListener('click', dismiss);
    allow.addEventListener('click', () => choose('yes'));
    decline.addEventListener('click', () => choose('no'));
    document.addEventListener('click', (event) => {
        if (!dock.inert && !dock.contains(event.target) && event.target !== settings) setOpen(false);
    });
    document.addEventListener('keydown', (event) => {
        if (!dock.inert && event.key === 'Escape' && !event.defaultPrevented) dismiss();
    });
    // Only the automatic first-visit prompt tucks on scroll. Dismissal never implies consent.
    window.addEventListener('scroll', () => {
        if (!dock.inert && details.hidden && window.scrollY > 100 && !footer.contains(document.activeElement)) setOpen(false);
    }, { passive: true });
    const reread = () => {
        syncTag();
        show(!dock.inert && !details.hidden, !details.hidden);
    };
    window.addEventListener('storage', (event) => {
        if (event.key === key || event.key === null) reread();
    });
    window.addEventListener('pageshow', (event) => { if (event.persisted) reread(); });
    syncTag();
    show(!gpc() && !['yes', 'no'].includes(store.get(key)));
})();
