import type { GitProvider, PRFilters, CreatePRParams, UpdatePRParams, InlineCommentTarget } from "../provider.js";
import type { PullRequest, PRComment, PipelineStatus, Repository } from "../types.js";
import { providerFetch } from "../http.js";
import { NotFoundError } from "../errors.js";

const API = "https://api.github.com";

function mapPR(pr: any): PullRequest {
  return {
    id: pr.number,
    title: pr.title,
    description: pr.body || "",
    state: pr.state === "open" ? "open" : pr.merged_at ? "merged" : "declined",
    author: pr.user?.login || "",
    source_branch: pr.head?.ref || "",
    target_branch: pr.base?.ref || "",
    created_at: pr.created_at,
    updated_at: pr.updated_at,
    url: pr.html_url,
    reviewers: (pr.requested_reviewers || []).map((r: any) => r.login),
    comment_count: (pr.comments || 0) + (pr.review_comments || 0),
    approved: false, // requires separate reviews endpoint
  };
}

function mapComment(c: any): PRComment {
  return {
    id: String(c.id),
    author: c.user?.login || "",
    body: c.body || "",
    created_at: c.created_at,
    updated_at: c.updated_at,
    file: c.path,
    line: c.line || c.original_line,
    is_reply: !!c.in_reply_to_id,
    is_resolved: false, // GitHub doesn't have native thread resolution on comments
    parent_id: c.in_reply_to_id ? String(c.in_reply_to_id) : undefined,
  };
}

export class GitHubProvider implements GitProvider {
  readonly name = "github";

  async getRepository(owner: string, repo: string): Promise<Repository> {
    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}`);
    if (!data) throw new NotFoundError("repository", `${owner}/${repo}`);
    return {
      name: data.name,
      full_name: data.full_name,
      description: data.description || "",
      default_branch: data.default_branch,
      url: data.html_url,
      is_private: data.private,
      language: data.language || "",
    };
  }

  async listPullRequests(owner: string, repo: string, filters?: PRFilters): Promise<PullRequest[]> {
    const params = new URLSearchParams({ per_page: "50" });
    if (filters?.state && filters.state !== "all") params.set("state", filters.state);
    else params.set("state", "open");

    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls?${params}`);
    let prs: PullRequest[] = (data || []).map(mapPR);
    if (filters?.author) {
      prs = prs.filter((pr) => pr.author.toLowerCase() === filters.author!.toLowerCase());
    }
    return prs;
  }

  async getPullRequest(owner: string, repo: string, prId: number): Promise<PullRequest> {
    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}`);
    if (!data) throw new NotFoundError("pull request", `#${prId}`);

    const pr = mapPR(data);
    // Check approval status from reviews
    const reviews = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}/reviews`);
    if (reviews) {
      pr.approved = reviews.some((r: any) => r.state === "APPROVED");
    }
    return pr;
  }

  async createPullRequest(owner: string, repo: string, params: CreatePRParams): Promise<PullRequest> {
    const body: any = {
      title: params.title,
      head: params.source_branch,
      base: params.target_branch,
      body: params.description || "",
    };
    if (params.reviewers?.length) {
      body.reviewers = params.reviewers;
    }
    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    return mapPR(data);
  }

  async updatePullRequest(owner: string, repo: string, prId: number, params: UpdatePRParams): Promise<PullRequest> {
    const body: any = {};
    if (params.title !== undefined) body.title = params.title;
    if (params.description !== undefined) body.body = params.description;
    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    if (!data) throw new NotFoundError("pull request", `#${prId}`);

    if (params.reviewers?.length) {
      await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}/requested_reviewers`, {
        method: "POST",
        body: JSON.stringify({ reviewers: params.reviewers }),
      });
    }
    return mapPR(data);
  }

  async listPRComments(owner: string, repo: string, prId: number): Promise<PRComment[]> {
    // Get both issue comments and review comments
    const [issueComments, reviewComments] = await Promise.all([
      providerFetch("github", `${API}/repos/${owner}/${repo}/issues/${prId}/comments?per_page=100`),
      providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}/comments?per_page=100`),
    ]);
    const mapped = [
      ...(issueComments || []).map((c: any) => ({
        ...mapComment(c),
        is_reply: false,
      })),
      ...(reviewComments || []).map(mapComment),
    ];
    return mapped.sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  async addPRComment(
    owner: string, repo: string, prId: number, body: string, inline?: InlineCommentTarget,
  ): Promise<PRComment> {
    if (inline) {
      // Review comment on a specific file/line
      const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}/comments`, {
        method: "POST",
        body: JSON.stringify({
          body,
          path: inline.file,
          line: inline.line,
          commit_id: await this.getHeadCommit(owner, repo, prId),
        }),
      });
      return mapComment(data);
    }
    // General issue comment
    const data = await providerFetch("github", `${API}/repos/${owner}/${repo}/issues/${prId}/comments`, {
      method: "POST",
      body: JSON.stringify({ body }),
    });
    return mapComment(data);
  }

  async approvePullRequest(owner: string, repo: string, prId: number): Promise<void> {
    await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}/reviews`, {
      method: "POST",
      body: JSON.stringify({ event: "APPROVE" }),
    });
  }

  async getPipelineStatus(owner: string, repo: string, prId: number): Promise<PipelineStatus> {
    // Get the PR's head SHA, then check status
    const pr = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}`);
    if (!pr) throw new NotFoundError("pull request", `#${prId}`);

    const sha = pr.head.sha;
    const checks = await providerFetch("github", `${API}/repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=100`);

    const runs = checks?.check_runs || [];
    const overallState = runs.every((r: any) => r.conclusion === "success")
      ? "successful"
      : runs.some((r: any) => r.status === "in_progress")
        ? "in_progress"
        : runs.some((r: any) => r.conclusion === "failure")
          ? "failed"
          : "pending";

    return {
      state: overallState,
      stages: runs.map((r: any) => ({
        name: r.name,
        state: r.conclusion || r.status,
        url: r.html_url,
      })),
      url: `https://github.com/${owner}/${repo}/pull/${prId}/checks`,
    };
  }

  private async getHeadCommit(owner: string, repo: string, prId: number): Promise<string> {
    const pr = await providerFetch("github", `${API}/repos/${owner}/${repo}/pulls/${prId}`);
    return pr.head.sha;
  }
}
