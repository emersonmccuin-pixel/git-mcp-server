import * as fs from "node:fs";
import * as path from "node:path";
import type { ProviderType, RepoRef } from "./types.js";

const PROVIDER_HOSTS: Record<string, ProviderType> = {
  "github.com": "github",
  "bitbucket.org": "bitbucket",
  "gitlab.com": "gitlab",
};

/**
 * Parse a git remote URL into provider + owner + repo.
 * Supports SSH (git@host:owner/repo.git) and HTTPS (https://host/owner/repo.git).
 */
export function parseRemoteUrl(url: string): RepoRef | null {
  // SSH: git@github.com:owner/repo.git
  const sshMatch = url.match(/^git@([^:]+):([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (sshMatch) {
    const host = sshMatch[1];
    const provider = PROVIDER_HOSTS[host];
    if (!provider) return null;
    return { provider, owner: sshMatch[2], repo: sshMatch[3] };
  }

  // HTTPS: https://github.com/owner/repo.git
  const httpsMatch = url.match(/^https?:\/\/([^/]+)\/([^/]+)\/([^/]+?)(?:\.git)?$/);
  if (httpsMatch) {
    const host = httpsMatch[1];
    const provider = PROVIDER_HOSTS[host];
    if (!provider) return null;
    return { provider, owner: httpsMatch[2], repo: httpsMatch[3] };
  }

  return null;
}

/**
 * Read the git config from a directory and extract the origin remote URL.
 */
function readGitRemote(dir: string): string | null {
  const configPath = path.join(dir, ".git", "config");
  if (!fs.existsSync(configPath)) return null;

  const content = fs.readFileSync(configPath, "utf-8");
  const match = content.match(/\[remote "origin"\][^[]*url\s*=\s*(.+)/m);
  return match ? match[1].trim() : null;
}

/**
 * Auto-detect provider and repo from the current working directory's git config.
 */
export function detectFromCwd(): RepoRef | null {
  const remoteUrl = readGitRemote(process.cwd());
  if (!remoteUrl) return null;
  return parseRemoteUrl(remoteUrl);
}
