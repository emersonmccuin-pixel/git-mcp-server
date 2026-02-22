import type {
  PullRequest,
  PRComment,
  PipelineStatus,
  Repository,
} from "./types.js";

export interface PRFilters {
  state?: string;
  author?: string;
}

export interface CreatePRParams {
  title: string;
  source_branch: string;
  target_branch: string;
  description?: string;
  reviewers?: string[];
}

export interface UpdatePRParams {
  title?: string;
  description?: string;
  reviewers?: string[];
}

export interface InlineCommentTarget {
  file: string;
  line: number;
}

export interface GitProvider {
  readonly name: string;

  // Repository
  getRepository(owner: string, repo: string): Promise<Repository>;

  // Pull Requests
  listPullRequests(owner: string, repo: string, filters?: PRFilters): Promise<PullRequest[]>;
  getPullRequest(owner: string, repo: string, prId: number): Promise<PullRequest>;
  createPullRequest(owner: string, repo: string, params: CreatePRParams): Promise<PullRequest>;
  updatePullRequest(owner: string, repo: string, prId: number, params: UpdatePRParams): Promise<PullRequest>;

  // Comments
  listPRComments(owner: string, repo: string, prId: number): Promise<PRComment[]>;
  addPRComment(owner: string, repo: string, prId: number, body: string, inline?: InlineCommentTarget): Promise<PRComment>;

  // Reviews
  approvePullRequest(owner: string, repo: string, prId: number): Promise<void>;

  // CI/CD
  getPipelineStatus(owner: string, repo: string, prId: number): Promise<PipelineStatus>;
}
