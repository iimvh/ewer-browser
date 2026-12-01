// Applies the saved theme before the first paint. Without a saved choice, and without
// scripts, the style sheet follows the system.
const colors = {light: '#f2f2f3', dark: '#111112'};

function saved() {
  try { return localStorage.getItem('theme'); } catch { return null; }
}

function apply(choice) {
  const fixed = Object.hasOwn(colors, choice);
  if (fixed) document.documentElement.dataset.theme = choice;
  else delete document.documentElement.dataset.theme;
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    meta.content = colors[fixed ? choice : meta.media.includes('dark') ? 'dark' : 'light'];
  }
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.setAttribute('aria-pressed', String(button.dataset.themeChoice === (fixed ? choice : 'system')));
  }
}

apply(saved());

addEventListener('DOMContentLoaded', () => {
  let choice = saved();
  apply(choice);
  const group = document.querySelector('.theme');
  group.hidden = false;
  group.addEventListener('click', event => {
    const button = event.target.closest('[data-theme-choice]');
    if (!button) return;
    choice = button.dataset.themeChoice;
    // A browser that blocks storage keeps the choice for this visit only.
    try { localStorage.setItem('theme', choice); } catch {}
    apply(choice);
  });
  // Another tab changed the theme.
  addEventListener('storage', () => apply(saved()));
});
