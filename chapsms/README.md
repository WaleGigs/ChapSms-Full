# ChapsSmS website

The Next.js front end for ChapsSmS. The API lives in `../backend`.

## Local development

From the repository root, start the API and the website together:

```bash
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000). Set `NEXT_PUBLIC_API_URL` in `.env.local` to point at the local API.

This project uses a Next.js version with breaking changes. Read `AGENTS.md` before changing it.

## Deployment

The site is self-hosted. Pushing to `main` builds and deploys it automatically.
