window.MC = window.MC || {};

MC.auth = {
  user: null,

  async fetchMe() {
    try {
      const { user } = await MC.api.get('/api/auth/me');
      this.user = user;
      return user;
    } catch {
      this.user = null;
      return null;
    }
  },

  async login(email, nickname, purpose, password) {
    const { user } = await MC.api.post('/api/auth/login', { email, nickname, purpose, password });
    this.user = user;
    return user;
  },

  async logout() {
    await MC.api.post('/api/auth/logout');
    this.user = null;
  }
};
