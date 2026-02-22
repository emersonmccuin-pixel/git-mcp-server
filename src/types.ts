export type ProviderType = "github" | "bitbucket" | "gitlab";

export interface RepoRef {
  provider: ProviderType;
  owner: string;
  repo: string;
}

export interface PullRequest {
  id: number;
  title: string;
  description: string;
  state: string;
  author: string;
  source_branch: string;
  target_branch: string;
  created_at: string;
  updated_at: string;
  url: string;
  reviewers: string[];
  comment_count: number;
  approved: boolean;
}

export interface PRComment {
  id: string;
  author: string;
  body: string;
  created_at: string;
  updated_at: string;
  file?: string;
  line?: number;
  is_reply: boolean;
  is_resolved: boolean;
  parent_id?: string;
}

export interface PipelineStatus {
  state: string;
  stages: PipelineStage[];
  url: string;
}

export interface PipelineStage {
  name: string;
  state: string;
  url?: string;
}

export interface Repository {
  name: string;
  full_name: string;
  description: string;
  default_branch: string;
  url: string;
  is_private: boolean;
  language: string;
}

export interface JiraTicket {
  key: string;
  summary: string;
  status: string;
  assignee: string | null;
  type: string;
  priority: string;
  description: string;
  epic_key: string | null;
  sprint: string | null;
  url: string;
}
