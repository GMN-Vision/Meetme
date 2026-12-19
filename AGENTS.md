# Melanam

- For UI work, read `DESIGN.md` and inspect the affected route and shared components. Use Taste (`design-taste-frontend`) for substantial visual design work.
- Use `ecc-planning` for multi-step features, `tdd-workflow` for behavior changes that need regression coverage, `verification-loop` for broader validation, and `ecc-code-review` for review. Select the workflows that fit the task.
- Preserve existing functionality, including meeting and media lifecycles. Use the npm lockfile and existing scripts such as `npm run test:meeting` and `npm run build`. Run `npm run lint` when ESLint is configured. Report checks that could not run.
- Ask before adding paid services or changing the application's model provider.
