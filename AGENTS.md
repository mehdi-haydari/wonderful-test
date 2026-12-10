# Implementation instructions

- Read spec.md before implementation. Implement only the task ID explicitly
  authorized in the current prompt, verify it, report and stop.
- Ask when an ambiguous requirement affects correctness or observable behaviour.
  Do not invent business rules. Make routine implementation choices within scope.
- Use TypeScript. Keep matching logic independent of transport, storage and the LLM.
- Use minimal dependencies needed for the authorized task and include a lockfile.
- Treat existing Python files as reference; preserve them until replacement is verified.
- Test with local fixtures and mocked external responses. Use fixed extracted JSON
  until live LLM integration is part of an authorized task.
- Keep API keys server-side and outside frontend code, source control and logs.
  Local secrets belong in an ignored environment file.
- Use a configured company source for real refreshes; do not invent an endpoint
  or present fixture reads as company API synchronization.
- Keep the implementation small and limited to the current task.
- Report changed files, exact verification commands/results and unresolved questions.
  Mark a task complete only after implementation and verification.
