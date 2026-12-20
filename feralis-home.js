(() => {
    const toggle = document.getElementById('nav-toggle');
    const navigation = document.getElementById('primary-nav');
    const year = document.getElementById('footer-year');

    window.lucide?.createIcons();
    if (year) year.textContent = String(new Date().getFullYear());
    if (!toggle || !navigation) return;

    function setMenuOpen(open) {
        toggle.setAttribute('aria-expanded', String(open));
        toggle.setAttribute('aria-label', open ? 'Close navigation' : 'Open navigation');
        navigation.classList.toggle('is-open', open);
        document.body.classList.toggle('menu-open', open);
    }

    toggle.addEventListener('click', () => setMenuOpen(toggle.getAttribute('aria-expanded') !== 'true'));
    navigation.addEventListener('click', (event) => {
        if (event.target.closest('a')) setMenuOpen(false);
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') setMenuOpen(false);
    });
    window.matchMedia('(min-width: 901px)').addEventListener('change', (event) => {
        if (event.matches) setMenuOpen(false);
    });
})();