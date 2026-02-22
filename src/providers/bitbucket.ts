import type { GitProvider, PRFilters, CreatePRParams, UpdatePRParams, InlineCommentTarget } from "../provider.js";
import type { PullRequest, PRComment, PipelineStatus, Repository } from "../types.js";
import { providerFetch } from "../http.js";
import { NotFoundError } from "../errors.js";

const API = "https://api.bitbucket.org/2.0";

function mapState(state: string): string {
  switch (state) {
    case "OPEN": return "open";
    case "MERGED": return "merged";
    case "DECLINED": return "declined";
    case "SUPERSEDED": return "superseded";
    default: return state.toLowerCase();
  }
}

function mapPR(pr: any): PullRequest {
  return {
    id: pr.id,
    title: pr.title,
    description: pr.description || "",
    state: mapState(pr.state),
    author: pr.author?.display_name || pr.author?.nickname || "",
    source_branch: pr.source?.branch?.name || "",
    target_branch: pr.destination?.branch?.name || "",
    created_at: pr.created_on,
    updated_at: pr.updated_on,
    url: pr.links?.html?.href || "",
    reviewers: (pr.reviewers || []).map((r: any) => r.display_name || r.nickname),
    comment_count: pr.comment_count || 0,
    approved: (pr.participants || []).some((p: any) => p.approved),
  };
}

function mapComment(c: any): PRComment {
  return {
    id: String(c.id),
    author: c.user?.display_name || c.user?.nickname || "",
    body: c.content?.raw || "",
    created_at: c.created_on,
    updated_at: c.updated_on,
    file: c.inline?.path,
    line: c.inline?.to,
    is_reply: !!c.parent,
    // Resolved threads have resolution: {}, unresolved have resolution: undefined
    is_resolved: c.inline ? c.resolution !== undefined && c.resolution !== null : false,
    parent_id: c.parent?.id ? String(c.parent.id) : undefined,
  };
}

export class BitbucketProvider implements GitProvider {
  readonly name = "bitbucket";

  async getRepository(owner: string, repo: string): Promise<Repository> {
    const data = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}`);
    if (!data) throw new NotFoundError("repository", `${owner}/${repo}`);
    return {
      name: data.name,
      full_name: data.full_name,
      description: data.description || "",
      default_branch: data.mainbranch?.name || "main",
      url: data.links?.html?.href || "",
      is_private: data.is_private,
      language: data.language || "",
    };
  }

  async listPullRequests(owner: string, repo: string, filters?: PRFilters): Promise<PullRequest[]> {
    const state = filters?.state?.toUpperCase() || "OPEN";
    const params = new URLSearchParams({ state, pagelen: "50" });
    const data = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}/pullrequests?${params}`);
    let prs: PullRequest[] = (data?.values || []).map(mapPR);
    if (filters?.author) {
      prs = prs.filter((pr) => pr.author.toLowerCase().includes(filters.author!.toLowerCase()));
    }
    return prs;
  }

  async getPullRequest(owner: string, repo: string, prId: number): Promise<PullRequest> {
    const data = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}/pullrequests/${prId}`);
    if (!data) throw new NotFoundError("pull request", `#${prId}`);
    return mapPR(data);
  }

  async createPullRequest(owner: string, repo: string, params: CreatePRParams): Promise<PullRequest> {
    const body: any = {
      title: params.title,
      source: { branch: { name: params.source_branch } },
      destination: { branch: { name: params.target_branch } },
      description: params.description || "",
    };
    if (params.reviewers?.length) {
      // Bitbucket expects reviewers as {uuid} objects — use account_id or uuid
      body.reviewers = params.reviewers.map((r) => ({ username: r }));
    }
    const data = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}/pullrequests`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return mapPR(data);
  }

  async updatePullRequest(owner: string, repo: string, prId: number, params: UpdatePRParams): Promise<PullRequest> {
    const body: any = {};
    if (params.title !== undefined) body.title = params.title;
    if (params.description !== undefined) body.description = params.description;
    if (params.reviewers?.length) {
      body.reviewers = params.reviewers.map((r) => ({ username: r }));
    }
    const data = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}/pullrequests/${prId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
    if (!data) throw new NotFoundError("pull request", `#${prId}`);
    return mapPR(data);
  }

  async listPRComments(owner: string, repo: string, prId: number): Promise<PRComment[]> {
    const data = await providerFetch(
      "bitbucket",
      `${API}/repositories/${owner}/${repo}/pullrequests/${prId}/comments?pagelen=100`,
    );
    // Filter to top-level inline comments only (c.inline && !c.parent for counting)
    return (data?.values || []).map(mapComment);
  }

  async addPRComment(
    owner: string, repo: string, prId: number, body: string, inline?: InlineCommentTarget,
  ): Promise<PRComment> {
    const payload: any = {
      content: { raw: body },
    };
    if (inline) {
      payload.inline = { path: inline.file, to: inline.line };
    }
    const data = await providerFetch(
      "bitbucket",
      `${API}/repositories/${owner}/${repo}/pullrequests/${prId}/comments`,
      { method: "POST", body: JSON.stringify(payload) },
    );
    return mapComment(data);
  }

  async approvePullRequest(owner: string, repo: string, prId: number): Promise<void> {
    await providerFetch(
      "bitbucket",
      `${API}/repositories/${owner}/${repo}/pullrequests/${prId}/approve`,
      { method: "POST" },
    );
  }

  async getPipelineStatus(owner: string, repo: string, prId: number): Promise<PipelineStatus> {
    // Get PR to find the source commit
    const pr = await providerFetch("bitbucket", `${API}/repositories/${owner}/${repo}/pullrequests/${prId}`);
    if (!pr) throw new NotFoundError("pull request", `#${prId}`);

    const commit = pr.source?.commit?.hash;
    if (!commit) {
      return { state: "unknown", stages: [], url: "" };
    }

    const data = await providerFetch(
      "bitbucket",
      `${API}/repositories/${owner}/${repo}/commit/${commit}/statuses?pagelen=100`,
    );

    const statuses = data?.values || [];
    const overallState = statuses.every((s: any) => s.state === "SUCCESSFUL")
      ? "successful"
      : statuses.some((s: any) => s.state === "INPROGRESS")
        ? "in_progress"
        : statuses.some((s: any) => s.state === "FAILED")
          ? "failed"
          : "pending";

    return {
      state: overallState,
      stages: statuses.map((s: any) => ({
        name: s.name,
        state: s.state.toLowerCase(),
        url: s.url,
      })),
      url: pr.links?.html?.href ? `${pr.links.html.href}/pipelines` : "",
    };
  }
}
