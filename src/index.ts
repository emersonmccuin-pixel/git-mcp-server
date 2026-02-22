import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import type { ProviderType, RepoRef } from "./types.js";
import type { GitProvider } from "./provider.js";
import { GitMcpError } from "./errors.js";
import { detectFromCwd } from "./detection.js";
import { loadAuthConfig } from "./http.js";
import { GitHubProvider } from "./providers/github.js";
import { BitbucketProvider } from "./providers/bitbucket.js";
import { GitLabProvider } from "./providers/gitlab.js";
import * as jira from "./jira.js";

// --- Providers ---

const providers: Record<ProviderType, GitProvider> = {
  github: new GitHubProvider(),
  bitbucket: new BitbucketProvider(),
  gitlab: new GitLabProvider(),
};

// --- Auto-detected defaults ---

let defaultRef: RepoRef | null = null;

function resolveProvider(providerParam?: string): GitProvider {
  const name = (providerParam || defaultRef?.provider) as ProviderType | undefined;
  if (!name) throw new GitMcpError("NO_PROVIDER", "No provider specified and none detected from git remote. Pass provider param or run from a git repo.");
  const p = providers[name];
  if (!p) throw new GitMcpError("UNKNOWN_PROVIDER", `Unknown provider: ${name}. Use github, bitbucket, or gitlab.`);
  return p;
}

function resolveRepo(repoParam?: string): { owner: string; repo: string } {
  if (repoParam) {
    const parts = repoParam.split("/");
    if (parts.length !== 2) throw new GitMcpError("INVALID_REPO", `Repo must be owner/repo format. Got: ${repoParam}`);
    return { owner: parts[0], repo: parts[1] };
  }
  if (defaultRef) return { owner: defaultRef.owner, repo: defaultRef.repo };
  throw new GitMcpError("NO_REPO", "No repo specified and none detected from git remote. Pass repo param or run from a git repo.");
}

// --- Response helpers ---

function jsonResponse(data: any) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
  };
}

function errorResponse(err: GitMcpError) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ error: err.code, message: err.message }) }],
    isError: true as const,
  };
}

// --- Server ---

const server = new McpServer(
  { name: "git-mcp", version: "0.1.0" },
  {
    instructions: [
      "Unified git provider MCP server. Supports GitHub, Bitbucket, and GitLab.",
      "Auto-detects provider and repo from the local git remote when available.",
      "All git tools accept optional `provider` and `repo` params to override defaults.",
      "Jira tools require JIRA_HOST, JIRA_EMAIL, and JIRA_API_TOKEN env vars.",
    ].join(" "),
  },
);

// ============================================================
// Read Tools
// ============================================================

server.tool(
  "git_list_prs",
  "List pull requests / merge requests",
  {
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
    state: z.string().optional().describe("Filter by state: open, merged, declined (default: open)"),
    author: z.string().optional().describe("Filter by author username"),
  },
  async ({ repo, provider, state, author }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const prs = await p.listPullRequests(r.owner, r.repo, { state, author });
      return jsonResponse(prs);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_get_pr",
  "Get a single pull request / merge request with full details",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const pr = await p.getPullRequest(r.owner, r.repo, pr_id);
      return jsonResponse(pr);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_pr_comments",
  "List comments on a pull request / merge request",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const comments = await p.listPRComments(r.owner, r.repo, pr_id);
      return jsonResponse(comments);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_pr_status",
  "Get CI/CD pipeline status for a pull request",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const status = await p.getPipelineStatus(r.owner, r.repo, pr_id);
      return jsonResponse(status);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_repo_info",
  "Get repository metadata",
  {
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const info = await p.getRepository(r.owner, r.repo);
      return jsonResponse(info);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "jira_get_ticket",
  "Get a Jira ticket by key",
  {
    ticket_key: z.string().describe("Jira ticket key (e.g., NT-2001)"),
  },
  async ({ ticket_key }) => {
    try {
      const ticket = await jira.getTicket(ticket_key);
      return jsonResponse(ticket);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "jira_list_tickets",
  "List Jira tickets with filters",
  {
    project: z.string().optional().describe("Jira project key (e.g., NT)"),
    epic: z.string().optional().describe("Filter by epic/parent ticket key"),
    sprint: z.string().optional().describe("Filter by sprint name"),
    assignee: z.string().optional().describe("Filter by assignee"),
    status: z.string().optional().describe("Filter by status name"),
  },
  async (params) => {
    try {
      const tickets = await jira.listTickets(params);
      return jsonResponse(tickets);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

// ============================================================
// Write Tools
// ============================================================

server.tool(
  "git_create_pr",
  "Create a new pull request / merge request",
  {
    title: z.string().describe("PR title"),
    source_branch: z.string().describe("Source branch name"),
    target_branch: z.string().describe("Target branch name"),
    description: z.string().optional().describe("PR description/body"),
    reviewers: z.array(z.string()).optional().describe("List of reviewer usernames"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ title, source_branch, target_branch, description, reviewers, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const pr = await p.createPullRequest(r.owner, r.repo, { title, source_branch, target_branch, description, reviewers });
      return jsonResponse(pr);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_update_pr",
  "Update an existing pull request / merge request",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    title: z.string().optional().describe("New title"),
    description: z.string().optional().describe("New description/body"),
    reviewers: z.array(z.string()).optional().describe("Updated reviewer usernames"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, title, description, reviewers, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const pr = await p.updatePullRequest(r.owner, r.repo, pr_id, { title, description, reviewers });
      return jsonResponse(pr);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_comment",
  "Add a comment to a pull request / merge request",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    body: z.string().describe("Comment body (markdown)"),
    file: z.string().optional().describe("File path for inline comment"),
    line: z.number().optional().describe("Line number for inline comment"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, body, file, line, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      const inline = file && line ? { file, line } : undefined;
      const comment = await p.addPRComment(r.owner, r.repo, pr_id, body, inline);
      return jsonResponse(comment);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "git_approve_pr",
  "Approve a pull request / merge request",
  {
    pr_id: z.number().describe("Pull request number/ID"),
    repo: z.string().optional().describe("owner/repo (auto-detected if omitted)"),
    provider: z.string().optional().describe("github, bitbucket, or gitlab (auto-detected if omitted)"),
  },
  async ({ pr_id, repo, provider }) => {
    try {
      const p = resolveProvider(provider);
      const r = resolveRepo(repo);
      await p.approvePullRequest(r.owner, r.repo, pr_id);
      return jsonResponse({ approved: true, pr_id });
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "jira_transition",
  "Transition a Jira ticket to a new status",
  {
    ticket_key: z.string().describe("Jira ticket key (e.g., NT-2001)"),
    status: z.string().describe("Target status name (e.g., In Progress, Done)"),
  },
  async ({ ticket_key, status }) => {
    try {
      const ticket = await jira.transitionTicket(ticket_key, status);
      return jsonResponse(ticket);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

server.tool(
  "jira_comment",
  "Add a comment to a Jira ticket",
  {
    ticket_key: z.string().describe("Jira ticket key (e.g., NT-2001)"),
    body: z.string().describe("Comment text"),
  },
  async ({ ticket_key, body }) => {
    try {
      const result = await jira.addComment(ticket_key, body);
      return jsonResponse(result);
    } catch (err) {
      if (err instanceof GitMcpError) return errorResponse(err);
      throw err;
    }
  },
);

// ============================================================
// Startup
// ============================================================

async function main() {
  // Load auth config early to surface missing env vars
  const auth = loadAuthConfig();
  const configured = Object.entries(auth).filter(([, v]) => v).map(([k]) => k);
  console.error(`[git-mcp] Auth configured for: ${configured.length ? configured.join(", ") : "none"}`);

  // Auto-detect provider/repo from CWD
  defaultRef = detectFromCwd();
  if (defaultRef) {
    console.error(`[git-mcp] Detected: ${defaultRef.provider} ${defaultRef.owner}/${defaultRef.repo}`);
  } else {
    console.error("[git-mcp] No git remote detected — provider/repo must be passed per tool call");
  }

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[git-mcp] MCP server running on stdio");
}

main().catch((err) => {
  console.error("[git-mcp] Fatal error:", err);
  process.exit(1);
});
