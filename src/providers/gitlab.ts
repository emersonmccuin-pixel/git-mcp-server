import type { GitProvider, PRFilters, CreatePRParams, UpdatePRParams, InlineCommentTarget } from "../provider.js";
import type { PullRequest, PRComment, PipelineStatus, Repository } from "../types.js";
import { providerFetch } from "../http.js";
import { NotFoundError } from "../errors.js";

const API = "https://gitlab.com/api/v4";

function projectPath(owner: string, repo: string): string {
  return encodeURIComponent(`${owner}/${repo}`);
}

function mapState(state: string): string {
  switch (state) {
    case "opened": return "open";
    case "merged": return "merged";
    case "closed": return "declined";
    default: return state;
  }
}

function mapMR(mr: any): PullRequest {
  return {
    id: mr.iid,
    title: mr.title,
    description: mr.description || "",
    state: mapState(mr.state),
    author: mr.author?.username || "",
    source_branch: mr.source_branch,
    target_branch: mr.target_branch,
    created_at: mr.created_at,
    updated_at: mr.updated_at,
    url: mr.web_url,
    reviewers: (mr.reviewers || []).map((r: any) => r.username),
    comment_count: mr.user_notes_count || 0,
    approved: false, // requires separate approvals endpoint
  };
}

function mapNote(n: any): PRComment {
  return {
    id: String(n.id),
    author: n.author?.username || "",
    body: n.body || "",
    created_at: n.created_at,
    updated_at: n.updated_at,
    file: n.position?.new_path || n.position?.old_path,
    line: n.position?.new_line,
    is_reply: !!n.in_reply_to_id,
    is_resolved: n.resolved || false,
    parent_id: n.in_reply_to_id ? String(n.in_reply_to_id) : undefined,
  };
}

export class GitLabProvider implements GitProvider {
  readonly name = "gitlab";

  async getRepository(owner: string, repo: string): Promise<Repository> {
    const data = await providerFetch("gitlab", `${API}/projects/${projectPath(owner, repo)}`);
    if (!data) throw new NotFoundError("repository", `${owner}/${repo}`);
    return {
      name: data.name,
      full_name: data.path_with_namespace,
      description: data.description || "",
      default_branch: data.default_branch,
      url: data.web_url,
      is_private: data.visibility === "private",
      language: "", // GitLab doesn't return a primary language on the project endpoint
    };
  }

  async listPullRequests(owner: string, repo: string, filters?: PRFilters): Promise<PullRequest[]> {
    const params = new URLSearchParams({ per_page: "50" });
    if (filters?.state) {
      // GitLab uses "opened", "closed", "merged"
      const stateMap: Record<string, string> = { open: "opened", merged: "merged", declined: "closed" };
      params.set("state", stateMap[filters.state] || filters.state);
    } else {
      params.set("state", "opened");
    }
    if (filters?.author) params.set("author_username", filters.author);

    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests?${params}`,
    );
    return (data || []).map(mapMR);
  }

  async getPullRequest(owner: string, repo: string, prId: number): Promise<PullRequest> {
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}`,
    );
    if (!data) throw new NotFoundError("merge request", `!${prId}`);

    const mr = mapMR(data);
    // Check approvals
    const approvals = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/approvals`,
    );
    if (approvals) {
      mr.approved = approvals.approved || false;
    }
    return mr;
  }

  async createPullRequest(owner: string, repo: string, params: CreatePRParams): Promise<PullRequest> {
    const body: any = {
      title: params.title,
      source_branch: params.source_branch,
      target_branch: params.target_branch,
      description: params.description || "",
    };
    if (params.reviewers?.length) {
      // GitLab expects reviewer_ids — would need user ID lookup
      // For now, set as assignee usernames (simplified)
    }
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests`,
      { method: "POST", body: JSON.stringify(body) },
    );
    return mapMR(data);
  }

  async updatePullRequest(owner: string, repo: string, prId: number, params: UpdatePRParams): Promise<PullRequest> {
    const body: any = {};
    if (params.title !== undefined) body.title = params.title;
    if (params.description !== undefined) body.description = params.description;
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}`,
      { method: "PUT", body: JSON.stringify(body) },
    );
    if (!data) throw new NotFoundError("merge request", `!${prId}`);
    return mapMR(data);
  }

  async listPRComments(owner: string, repo: string, prId: number): Promise<PRComment[]> {
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/notes?per_page=100&sort=asc`,
    );
    // Filter out system notes (auto-generated by GitLab)
    return (data || []).filter((n: any) => !n.system).map(mapNote);
  }

  async addPRComment(
    owner: string, repo: string, prId: number, body: string, inline?: InlineCommentTarget,
  ): Promise<PRComment> {
    if (inline) {
      // GitLab diff notes require position object with SHA refs
      // Simplified: create as a regular note with file reference in the body
      const prefixed = `**${inline.file}:${inline.line}**\n\n${body}`;
      const data = await providerFetch(
        "gitlab",
        `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/notes`,
        { method: "POST", body: JSON.stringify({ body: prefixed }) },
      );
      return mapNote(data);
    }
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/notes`,
      { method: "POST", body: JSON.stringify({ body }) },
    );
    return mapNote(data);
  }

  async approvePullRequest(owner: string, repo: string, prId: number): Promise<void> {
    await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/approve`,
      { method: "POST" },
    );
  }

  async getPipelineStatus(owner: string, repo: string, prId: number): Promise<PipelineStatus> {
    // Get MR pipelines
    const data = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/merge_requests/${prId}/pipelines`,
    );
    if (!data?.length) {
      return { state: "unknown", stages: [], url: "" };
    }

    // Get the latest pipeline's details
    const latest = data[0];
    const pipeline = await providerFetch(
      "gitlab",
      `${API}/projects/${projectPath(owner, repo)}/pipelines/${latest.id}/jobs?per_page=100`,
    );

    const jobs = pipeline || [];
    return {
      state: latest.status,
      stages: jobs.map((j: any) => ({
        name: `${j.stage}: ${j.name}`,
        state: j.status,
        url: j.web_url,
      })),
      url: latest.web_url,
    };
  }
}
