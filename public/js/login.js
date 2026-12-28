'use strict';

(async function initLogin() {
  // Redirect immediately if already signed in
  try {
    const me = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (me.ok) {
      window.location.href = '/app';
      return;
    }
  } catch {
    // ignore
  }

  const form = document.getElementById('loginForm');
  const alertBox = document.getElementById('loginAlert');
  const btn = document.getElementById('loginBtn');
  const userInput = document.getElementById('username');
  const passInput = document.getElementById('password');
  const togglePassBtn = document.getElementById('togglePassBtn');

  if (togglePassBtn) {
    togglePassBtn.addEventListener('click', () => {
      const showing = passInput.type === 'text';
      passInput.type = showing ? 'password' : 'text';
      togglePassBtn.textContent = showing ? 'Show' : 'Hide';
    });
  }

  document.querySelectorAll('.js-quick-role').forEach((roleBtn) => {
    roleBtn.addEventListener('click', () => {
      userInput.value = roleBtn.dataset.user || '';
      passInput.value = roleBtn.dataset.pass || '';
      alertBox.style.display = 'none';
    });
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    alertBox.style.display = 'none';
    btn.disabled = true;
    btn.textContent = 'Signing in...';

    try {
      const username = document.getElementById('username').value.trim();
      const password = document.getElementById('password').value;

      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json().catch(() => ({ ok: false, error: 'Server error' }));

      if (!res.ok || !data.ok) {
        alertBox.textContent = data.error || 'Invalid credentials.';
        alertBox.style.display = 'flex';
        return;
      }

      window.location.href = '/app#dashboard';
    } catch {
      alertBox.textContent = 'Cannot reach server. Make sure Node.js server is running.';
      alertBox.style.display = 'flex';
    } finally {
      btn.disabled = false;
      btn.textContent = 'Sign In';
    }
  });
})();
