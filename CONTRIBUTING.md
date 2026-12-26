# Contributing to Tactical Naval Warfare 3D

Thank you for your interest in contributing! Whether you're reporting a bug, suggesting a feature, or submitting a pull request, your help is welcome.

## Development Setup

1. Fork the repository and clone your fork:
   ```bash
   git clone https://github.com/<your-username>/Tactical-Naval-Warfare-3D.git
   cd Tactical-Naval-Warfare-3D
   ```
2. Install dependencies (Node.js 20+ required):
   ```bash
   npm install
   ```
3. Run the development servers in two terminals:
   ```bash
   npm run dev:server
   npm run dev:client
   ```

## Before Submitting a Pull Request

Please make sure all checks pass locally:

```bash
npm run typecheck
npm test
npm run build
```

## Guidelines

- Keep pull requests focused on a single feature, fix, or improvement.
- Preserve server-authoritative game rules and fog-of-war sanitization (never leak hidden ship or mine coordinates to opponents or spectators).
- Follow existing TypeScript strictness and workspace boundaries (`shared/`, `server/`, `client/`).
- Add or update unit tests in `server/src/__tests__/` when changing game rules or room behavior.

## Reporting Issues

Please use the [Bug Report](.github/ISSUE_TEMPLATE/bug_report.md) or [Feature Request](.github/ISSUE_TEMPLATE/feature_request.md) templates when opening a GitHub issue.
