# Git MCP Server — Claude Code Instructions

## Quick Reference

- **Build:** `npx tsc`
- **Syntax check:** `npx tsc --noEmit`
- **Run:** `node dist/index.js`
- **Imports:** Always use `.js` extension (`import { foo } from "./bar.js"`)
- **Module system:** ESM with Node16 resolution

## Project Context

Unified MCP server for git provider integration. Tracked in WCP namespace `GIT`, planning spike is `GIT-1`.

### Scope

- Auto-detect provider (Bitbucket, GitHub, GitLab) from repo config
- Read: PRs, comments, reviews, Jira tickets, CI/CD status, repo metadata
- Write: create/update PRs, comment, resolve threads, transition Jira tickets, approve PRs

### Known API Gotchas (from prototyping)

- **Bitbucket comment counting:** filter to top-level inline comments only (`c.inline && !c.parent`). Replies have `resolution: undefined`, resolved threads have `resolution: {}`.
- **Bitbucket auth:** App tokens (ATATT prefix) need Basic auth with email as username.
- **Jira epic mapping:** CIA tickets live under epic NT-2039. Use `parent` field, not labels (inconsistent).

### Architecture

- TypeScript, MCP SDK (same stack as WCP)
- Standalone — no WCP dependency
- A Claude Code skill will combine this + WCP for unified project status
