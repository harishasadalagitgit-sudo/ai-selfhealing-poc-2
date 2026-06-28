// Shared auth utilities used by every page

const API = {
  getToken() { return localStorage.getItem('token'); },
  getUsername() { return localStorage.getItem('username'); },
  setSession(token, username) {
    localStorage.setItem('token', token);
    localStorage.setItem('username', username);
  },
  clearSession() {
    localStorage.removeItem('token');
    localStorage.removeItem('username');
  },
  isLoggedIn() { return !!this.getToken(); },

  async fetch(path, options = {}) {
    const token = this.getToken();
    const res = await fetch(path, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    });
    if (res.status === 401) {
      this.clearSession();
      window.location.href = '/';
      return null;
    }
    return res;
  },

  requireAuth() {
    if (!this.isLoggedIn()) window.location.href = '/';
  },

  async logout() {
    await this.fetch('/api/auth/logout', { method: 'POST' });
    this.clearSession();
    window.location.href = '/';
  },
};
