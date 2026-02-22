export class GitMcpError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

export class NotFoundError extends GitMcpError {
  constructor(resource: string, id: string) {
    super("NOT_FOUND", `${resource} ${id} not found`);
  }
}

export class AuthError extends GitMcpError {
  constructor(provider: string, detail?: string) {
    super("AUTH_ERROR", `${provider} auth failed${detail ? `: ${detail}` : ""}`);
  }
}

export class ProviderError extends GitMcpError {
  constructor(provider: string, status: number, detail: string) {
    super("PROVIDER_ERROR", `${provider} API ${status}: ${detail}`);
  }
}

export class ConfigError extends GitMcpError {
  constructor(message: string) {
    super("CONFIG_ERROR", message);
  }
}
