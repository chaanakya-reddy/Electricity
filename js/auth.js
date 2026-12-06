// ============================================================================
// CampusEnergy - Supabase Auth & Protected Route Guard
// ============================================================================
(function () {
  const state = {
    session: null,
    user: null,
    profile: null,
    intendedRoute: null,
    listeners: []
  };

  const PROTECTED_ROUTES = new Set(["manage", "settings"]);
  let authListenerBound = false;
  let authSubscription = null;
  let authClient = null;

  function notify() {
    state.listeners.forEach((fn) => {
      try {
        fn({ ...state });
      } catch (err) {
        console.error("Auth listener error:", err);
      }
    });
  }

  function onChange(fn) {
    state.listeners.push(fn);
    return () => {
      state.listeners = state.listeners.filter((item) => item !== fn);
    };
  }

  async function syncSession() {
    const client = window.CampusDB.getClient();
    if (!client) {
      if (authSubscription) {
        authSubscription.unsubscribe();
        authSubscription = null;
      }
      authListenerBound = false;
      authClient = null;
      state.session = null;
      state.user = null;
      state.profile = null;
      notify();
      return;
    }

    if (authClient !== client) {
      if (authSubscription) authSubscription.unsubscribe();
      authSubscription = null;
      authListenerBound = false;
      authClient = client;
    }

    const { data, error } = await client.auth.getSession();
    if (error) {
      console.warn("getSession error:", error.message);
    }

    let verifiedUser = null;
    if (data?.session) {
      const userRes = await client.auth.getUser();
      if (!userRes.error && userRes.data?.user) {
        verifiedUser = userRes.data.user;
      } else {
        await client.auth.signOut();
      }
    }

    state.session = verifiedUser ? data.session : null;
    state.user = verifiedUser;
    state.profile = state.user ? await window.CampusDB.fetchProfile(state.user.id) : null;
    notify();

    if (!authListenerBound) {
      authListenerBound = true;
      const subscriptionResult = client.auth.onAuthStateChange(async (_event, newSession) => {
        state.session = newSession || null;
        state.user = state.session?.user || null;
        state.profile = state.user ? await window.CampusDB.fetchProfile(state.user.id) : null;
        notify();
      });
      authSubscription = subscriptionResult.data?.subscription || null;
    }
  }

  function isAuthenticated() {
    return Boolean(state.user);
  }

  function isAdmin() {
    return state.profile?.role === "admin";
  }

  function isProtectedRoute(routeName) {
    return PROTECTED_ROUTES.has(routeName);
  }

  function requireAuth(targetRoute) {
    if (!isProtectedRoute(targetRoute)) return true;
    if (isAuthenticated()) return true;

    state.intendedRoute = targetRoute;
    return false;
  }

  function consumeIntendedRoute() {
    const route = state.intendedRoute || "overview";
    state.intendedRoute = null;
    return route;
  }

  async function signIn(email, password) {
    const client = window.CampusDB.getClient();
    if (!client) throw new Error("Please connect your Supabase project first.");

    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    return data;
  }

  async function signUp() {
    throw new Error("Self-registration is disabled. Contact the administrator for an authorized account.");
  }

  async function sendMagicLink(email) {
    const client = window.CampusDB.getClient();
    if (!client) throw new Error("Please connect your Supabase project first.");

    const { data, error } = await client.auth.signInWithOtp({
      email,
      options: {
        shouldCreateUser: false,
        emailRedirectTo: window.location.href.split("#")[0]
      }
    });
    if (error) throw error;
    return data;
  }

  async function signOut() {
    const client = window.CampusDB.getClient();
    if (!client) return;
    const { error } = await client.auth.signOut();
    if (error) throw error;
  }

  window.CampusAuth = {
    getState: () => ({ ...state }),
    onChange,
    syncSession,
    isAuthenticated,
    isAdmin,
    isProtectedRoute,
    requireAuth,
    consumeIntendedRoute,
    signIn,
    signUp,
    sendMagicLink,
    signOut
  };
})();
