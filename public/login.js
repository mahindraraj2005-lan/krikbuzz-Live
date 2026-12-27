const TOKEN_KEY = 'krikbuzz_token';
const THEME_KEY = 'krikbuzz_sunset_theme';
const el = (id) => document.getElementById(id);

try {
  const savedTheme = localStorage.getItem(THEME_KEY);
  if (savedTheme === 'light') {
    document.documentElement.dataset.theme = 'light';
  }
} catch {
  // Ignore storage error
}

const urlParams = new URLSearchParams(window.location.search);
const paramMode = urlParams.get('mode');
let mode =
  paramMode === 'admin'
    ? 'admin'
    : paramMode === 'signup' || window.location.pathname.includes('signup')
      ? 'signup'
      : 'login';

function getSafeNextUrl() {
  const nextUrl = urlParams.get('next');
  if (nextUrl && nextUrl.startsWith('/') && !nextUrl.startsWith('//')) {
    return nextUrl;
  }
  const returnFeature = sessionStorage.getItem('krikbuzz_return_feature');
  if (returnFeature) {
    return `/?feature=${encodeURIComponent(returnFeature)}`;
  }
  return '/';
}

function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Ignore storage error
  }
}

function clearFormInputs() {
  el('auth-name').value = '';
  el('auth-email').value = '';
  el('auth-password').value = '';
}

function setMode(nextMode, { clear = false } = {}) {
  mode = nextMode === 'signup' || nextMode === 'admin' ? nextMode : 'login';
  const isSignup = mode === 'signup';
  const isAdmin = mode === 'admin';
  const showName = isSignup || isAdmin;

  if (clear) {
    clearFormInputs();
  }

  el('tab-login').classList.toggle('active', mode === 'login');
  el('tab-signup').classList.toggle('active', isSignup);

  el('auth-name-group').hidden = !showName;
  el('auth-name').required = showName;
  el('auth-name-label').textContent = isAdmin ? 'Admin Name' : 'Full Name';
  el('auth-name').placeholder = isAdmin ? 'Enter admin name' : 'Your full name';

  el('auth-password').minLength = isSignup ? 8 : 1;
  el('auth-password').placeholder = isSignup ? 'At least 8 characters' : 'Enter password';
  el('auth-pwd-hint').hidden = !isSignup;

  if (isAdmin) {
    el('auth-name').setAttribute('autocomplete', 'off');
    el('auth-email').setAttribute('autocomplete', 'off');
    el('auth-password').setAttribute('autocomplete', 'off');
    el('page-auth-title').textContent = 'Admin sign in';
    el('page-auth-subtitle').textContent = 'Enter admin name, email, and password to manage live match controls.';
    el('auth-submit-btn').textContent = 'Sign in as Admin';
    el('mode-helper-link-wrap').hidden = false;
    el('mode-helper-link-btn').textContent = '← Back to Fan Log in';
    el('mode-helper-link-btn').dataset.targetMode = 'login';
  } else if (isSignup) {
    el('auth-name').setAttribute('autocomplete', 'name');
    el('auth-email').setAttribute('autocomplete', 'email');
    el('auth-password').setAttribute('autocomplete', 'new-password');
    el('page-auth-title').textContent = 'Create a fan account';
    el('page-auth-subtitle').textContent = 'New accounts always start as a Fan.';
    el('auth-submit-btn').textContent = 'Create account';
    el('mode-helper-link-wrap').hidden = false;
    el('mode-helper-link-btn').textContent = 'Already have an account? Log in →';
    el('mode-helper-link-btn').dataset.targetMode = 'login';
  } else {
    el('auth-email').setAttribute('autocomplete', 'email');
    el('auth-password').setAttribute('autocomplete', 'current-password');
    el('page-auth-title').textContent = 'Log in to your account';
    el('page-auth-subtitle').textContent = 'Access predictions, leaderboard, Ask AI, and live fan chat.';
    el('auth-submit-btn').textContent = 'Log in';
    el('mode-helper-link-wrap').hidden = true;
  }

  el('forgot-pwd-note').hidden = true;
  el('auth-error').hidden = true;
}

async function submitAuth(email, password, name) {
  el('auth-error').hidden = true;

  if (mode === 'signup' && password.length < 8) {
    el('auth-error').hidden = false;
    el('auth-error').textContent = 'Password must be at least 8 characters.';
    return;
  }
  if (mode === 'admin' && !name) {
    el('auth-error').hidden = false;
    el('auth-error').textContent = 'Admin name, email, and password are required.';
    return;
  }

  el('auth-submit-btn').disabled = true;

  try {
    const endpoint = mode === 'signup' ? '/api/auth/signup' : '/api/auth/login';
    const payload =
      mode === 'signup'
        ? { email, password, name }
        : mode === 'admin'
          ? { name, email, password, adminOnly: true }
          : { email, password };

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || `Authentication failed (${res.status})`);
    }
    setToken(data.token);
    sessionStorage.removeItem('krikbuzz_guest');
    window.location.href = getSafeNextUrl();
  } catch (err) {
    el('auth-error').hidden = false;
    const msg = err.message || 'Authentication failed';
    el('auth-error').textContent =
      mode === 'login' && /invalid email or password/i.test(msg)
        ? `${msg}. New user? Click "Create account" above first.`
        : msg;
  } finally {
    el('auth-submit-btn').disabled = false;
  }
}

async function checkExistingSession() {
  const token = getToken();
  if (!token) return;
  try {
    const res = await fetch('/api/auth/me', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      setToken(null);
      return;
    }
    const data = await res.json();
    if (data.user) {
      el('already-signed-in').hidden = false;
      el('auth-card-body').hidden = true;
      el('current-user-label').textContent = `${data.user.name} (${data.user.role})`;
      el('continue-live-link').href = getSafeNextUrl();
    }
  } catch {
    // Keep form visible if offline
  }
}

el('tab-login').addEventListener('click', () => setMode('login'));
el('tab-signup').addEventListener('click', () => setMode('signup'));
el('mode-helper-link-btn').addEventListener('click', () => {
  setMode(el('mode-helper-link-btn').dataset.targetMode || 'login', { clear: true });
});

el('toggle-pwd-btn').addEventListener('click', () => {
  const input = el('auth-password');
  const hidden = input.type === 'password';
  input.type = hidden ? 'text' : 'password';
  el('toggle-pwd-btn').textContent = hidden ? 'Hide' : 'Show';
  el('toggle-pwd-btn').setAttribute('aria-label', hidden ? 'Hide password' : 'Show password');
});

el('login-page-form').addEventListener('submit', (e) => {
  e.preventDefault();
  void submitAuth(
    el('auth-email').value.trim(),
    el('auth-password').value,
    el('auth-name').value.trim()
  );
});

el('quick-fan-btn').addEventListener('click', () => {
  setMode('signup', { clear: true });
  el('auth-name').focus();
});

el('quick-analyst-btn')?.addEventListener('click', () => {
  setMode('signup', { clear: true });
  el('page-auth-title').textContent = 'Analyst & Fan Access';
  el('page-auth-subtitle').textContent = 'Create a Fan account (or log in) to access AI Match Analyst Q&A and World Scores analytics.';
  el('auth-name').focus();
});

el('forgot-pwd-btn')?.addEventListener('click', () => {
  el('forgot-pwd-note').hidden = !el('forgot-pwd-note').hidden;
});

el('quick-admin-btn').addEventListener('click', () => {
  setMode('admin', { clear: true });
  el('auth-name').focus();
});

el('switch-account-btn').addEventListener('click', () => {
  setToken(null);
  sessionStorage.removeItem('krikbuzz_guest');
  el('already-signed-in').hidden = true;
  el('auth-card-body').hidden = false;
});

el('guest-view-btn').addEventListener('click', () => {
  sessionStorage.setItem('krikbuzz_guest', '1');
  window.location.href = '/?guest=1';
});

el('guest-top-link').addEventListener('click', () => {
  sessionStorage.setItem('krikbuzz_guest', '1');
});

setMode(mode, { clear: mode === 'admin' });
void checkExistingSession();
