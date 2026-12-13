const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function assertEnvironmentName(value, label = "environment variable") {
  const name = String(value || "").trim();
  if (!ENV_NAME.test(name)) throw new Error(`${label} must be an environment-variable name, not a credential value`);
  return name;
}

export function environmentValue(name, label = "credential", env = process.env) {
  const variable = assertEnvironmentName(name, `${label} environment reference`);
  const value = env[variable];
  if (typeof value !== "string" || !value.length) throw new Error(`Missing ${label} environment variable ${variable}`);
  return value;
}

export function resolveEnvironmentReferences(value, label = "authentication value", env = process.env) {
  if (Array.isArray(value)) return value.map((item, index) => resolveEnvironmentReferences(item, `${label}[${index}]`, env));
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    if (keys.length === 1 && keys[0] === "env") return environmentValue(value.env, label, env);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolveEnvironmentReferences(item, `${label}.${key}`, env)]));
  }
  return value;
}

export function authEnvironmentNames(auth = {}) {
  const names = new Set();
  const visit = (value) => {
    if (Array.isArray(value)) return value.forEach(visit);
    if (!value || typeof value !== "object") return;
    if (Object.keys(value).length === 1 && typeof value.env === "string") names.add(value.env);
    for (const [key, child] of Object.entries(value)) {
      if (/env$/i.test(key) && typeof child === "string") names.add(child);
      else visit(child);
    }
  };
  visit(auth);
  return [...names].sort();
}

export function authenticationProfiles(auth = {}) {
  if (Array.isArray(auth.identities) && auth.identities.length) {
    const profiles = auth.identities.map((profile) => ({ ...profile, name: String(profile.name || "").trim() })).filter((profile) => profile.name);
    const invalid = profiles.find((profile) => !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(profile.name));
    if (invalid) throw new Error(`Invalid authentication identity ${invalid.name}`);
    if (new Set(profiles.map((profile) => profile.name)).size !== profiles.length) throw new Error("Authentication identity names must be unique");
    return profiles;
  }
  const legacyBrowserForm = auth.browserForm || auth.ui?.login || null;
  if (legacyBrowserForm || auth.tokenEnv || auth.token || auth.login) {
    const name = legacyBrowserForm?.identity || auth.defaultIdentity || "default";
    return [{
      name,
      roles: [name],
      ...(legacyBrowserForm ? { browserForm: legacyBrowserForm } : {}),
      ...(auth.tokenEnv ? { tokenEnv: auth.tokenEnv } : {}),
      ...(auth.token ? { token: auth.token } : {}),
      ...(auth.login ? { login: auth.login } : {}),
      ...(auth.ui ? { ui: auth.ui } : {}),
    }];
  }
  return [];
}

export function authenticationProfile(auth = {}, identity = null) {
  const profiles = authenticationProfiles(auth);
  if (!profiles.length) return null;
  const requested = identity || auth.defaultIdentity || profiles[0].name;
  const profile = profiles.find((candidate) => candidate.name === requested);
  if (!profile) throw new Error(`Unknown authentication identity ${requested}`);
  return profile;
}

export function browserIdentityNames(auth = {}) {
  return authenticationProfiles(auth).filter((profile) => profile.browserForm).map((profile) => profile.name);
}

export function browserFormConfiguration(auth = {}, identity = null) {
  const profile = authenticationProfile(auth, identity);
  return profile?.browserForm || null;
}
