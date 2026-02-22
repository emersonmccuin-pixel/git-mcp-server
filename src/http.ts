import type { ProviderType } from "./types.js";
import { AuthError, ProviderError } from "./errors.js";

interface AuthConfig {
  github?: { token: string };
  bitbucket?: { username: string; appPassword: string };
  gitlab?: { token: string };
  jira?: { host: string; email: string; apiToken: string };
}

let _authConfig: AuthConfig | null = null;

export function loadAuthConfig(): AuthConfig {
  if (_authConfig) return _authConfig;

  _authConfig = {};

  if (process.env.GITHUB_TOKEN) {
    _authConfig.github = { token: process.env.GITHUB_TOKEN };
  }
  if (process.env.BITBUCKET_USERNAME && process.env.BITBUCKET_APP_PASSWORD) {
    _authConfig.bitbucket = {
      username: process.env.BITBUCKET_USERNAME,
      appPassword: process.env.BITBUCKET_APP_PASSWORD,
    };
  }
  if (process.env.GITLAB_TOKEN) {
    _authConfig.gitlab = { token: process.env.GITLAB_TOKEN };
  }
  if (process.env.JIRA_HOST && process.env.JIRA_EMAIL && process.env.JIRA_API_TOKEN) {
    _authConfig.jira = {
      host: process.env.JIRA_HOST,
      email: process.env.JIRA_EMAIL,
      apiToken: process.env.JIRA_API_TOKEN,
    };
  }

  return _authConfig;
}

function authHeaders(provider: ProviderType): Record<string, string> {
  const config = loadAuthConfig();

  switch (provider) {
    case "github": {
      if (!config.github) throw new AuthError("github", "GITHUB_TOKEN not set");
      return { Authorization: `Bearer ${config.github.token}` };
    }
    case "bitbucket": {
      if (!config.bitbucket) throw new AuthError("bitbucket", "BITBUCKET_USERNAME / BITBUCKET_APP_PASSWORD not set");
      const basic = Buffer.from(`${config.bitbucket.username}:${config.bitbucket.appPassword}`).toString("base64");
      return { Authorization: `Basic ${basic}` };
    }
    case "gitlab": {
      if (!config.gitlab) throw new AuthError("gitlab", "GITLAB_TOKEN not set");
      return { "PRIVATE-TOKEN": config.gitlab.token };
    }
  }
}

export function jiraAuthHeaders(): Record<string, string> {
  const config = loadAuthConfig();
  if (!config.jira) throw new AuthError("jira", "JIRA_HOST / JIRA_EMAIL / JIRA_API_TOKEN not set");
  const basic = Buffer.from(`${config.jira.email}:${config.jira.apiToken}`).toString("base64");
  return { Authorization: `Basic ${basic}` };
}

export function jiraBaseUrl(): string {
  const config = loadAuthConfig();
  if (!config.jira) throw new AuthError("jira", "JIRA_HOST not set");
  return `https://${config.jira.host}`;
}

export async function providerFetch(
  provider: ProviderType,
  url: string,
  options: RequestInit = {},
): Promise<any> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...authHeaders(provider),
    ...(options.headers as Record<string, string> || {}),
  };

  const resp = await fetch(url, { ...options, headers });

  if (resp.status === 401 || resp.status === 403) {
    throw new AuthError(provider, `${resp.status} ${resp.statusText}`);
  }
  if (resp.status === 404) {
    return null; // caller handles not-found
  }
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new ProviderError(provider, resp.status, body.slice(0, 500));
  }

  if (resp.status === 204) return null;
  return resp.json();
}

export async function jiraFetch(path: string, options: RequestInit = {}): Promise<any> {
  const url = `${jiraBaseUrl()}/rest/api/3${path}`;
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...jiraAuthHeaders(),
    ...(options.headers as Record<string, string> || {}),
  };

  const resp = await fetch(url, { ...options, headers });

  if (resp.status === 401 || resp.status === 403) {
    throw new AuthError("jira", `${resp.status} ${resp.statusText}`);
  }
  if (resp.status === 404) return null;
  if (!resp.ok) {
    const body = await resp.text().catch(() => "");
    throw new ProviderError("jira", resp.status, body.slice(0, 500));
  }

  if (resp.status === 204) return null;
  return resp.json();
}
