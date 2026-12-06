# Kyriadon Website

The codebase for [kyriadon.xyz](https://kyriadon.xyz). This is a Next.js application built with the Pages Router. It contains the public website, Discord sign-in, account features, announcements, community documentation, and staff-facing tools.

This README is for developers and contributors. It describes the current application structure and the conventions to follow when making changes.

## Official links

| Destination | Link |
| --- | --- |
| Website | [kyriadon.xyz](https://kyriadon.xyz) |
| Discord | [Join the Discord](https://discord.gg/B6czYB7wa7) |
| YouTube | [@Kyriadon](https://youtube.com/@Kyriadon) |
| Minecraft profile | [Kyriadon on NameMC](https://namemc.com/profile/Kyriadon.1) |

## Technology

- **Framework:** Next.js 14, using the Pages Router and API Routes.
- **UI:** React 18.
- **Authentication:** NextAuth.js 4 with the Discord provider.
- **Styling:** CSS files and shared CSS variables; no utility-CSS framework.
- **State and persistence:** browser-side React state plus a small Upstash Redis REST key-value adapter.
- **Content sources:** JSON files for project/search records and initial announcement data; announcement and account state is handled by server-side modules.

The exact dependency versions and supported Node engine are defined in `package.json`.

## Local development

### Requirements

- Node.js **18.17 or newer**.
- npm.
- A Discord application for local Discord OAuth sign-in.
- Upstash Redis credentials for testing persistent account, announcement, staff, and moderation state. Local development can run without Redis, but the in-memory fallback is temporary.

### Install and start

```bash
git clone https://github.com/Kyriadon/Kyriadon.git
cd Kyriadon
npm install
npm run dev
```

Before starting the app, create `.env.local` in the repository root and add the variables below. Do not commit this file or place real credentials in tracked files.

```dotenv
NEXTAUTH_URL=http://localhost:3000
NEXTAUTH_SECRET=replace-with-a-long-random-secret
DISCORD_CLIENT_ID=your-discord-client-id
DISCORD_CLIENT_SECRET=your-discord-client-secret
DISCORD_INVITE_CODE=your-invite-code

# Required for persistent shared application state
KV_REST_API_URL=https://your-upstash-redis-url
KV_REST_API_TOKEN=your-upstash-redis-token
```

### Environment variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `NEXTAUTH_URL` | Yes for auth | Base URL of the running site, such as `http://localhost:3000`. |
| `NEXTAUTH_SECRET` | Yes for auth | Secret used by NextAuth to protect authentication tokens and sessions. Use a long, random value. |
| `DISCORD_CLIENT_ID` | Yes for Discord login | Discord OAuth application client ID. |
| `DISCORD_CLIENT_SECRET` | Yes for Discord login | Discord OAuth application client secret. |
| `DISCORD_INVITE_CODE` | No | Invite code used by the public Discord server profile/count lookup. Defaults to the community invite in the source. |
| `KV_REST_API_URL` | Recommended for persistent data | Upstash Redis REST URL. |
| `KV_REST_API_TOKEN` | Recommended for persistent data | Upstash Redis REST token. |
| `UPSTASH_REDIS_REST_URL` | Alternative name | Accepted as a fallback for `KV_REST_API_URL`. |
| `UPSTASH_REDIS_REST_TOKEN` | Alternative name | Accepted as a fallback for `KV_REST_API_TOKEN`. |

In the Discord Developer Portal, add this OAuth2 redirect URL:

```text
http://localhost:3000/api/auth/callback/discord
```

For a deployed environment, add the equivalent callback URL using that environment's public domain and set `NEXTAUTH_URL` to the same base URL.

NextAuth currently requests only the Discord `identify` scope. The application uses JWT-backed sessions; it does not require a separate authentication database.

### Available scripts

```bash
npm run dev      # Start the local development server
npm run build    # Create a production build
npm start        # Serve the production build
```

## Application architecture

The repository follows the Next.js Pages Router convention:

- Files in `pages/` define page routes.
- Files in `pages/api/` define server-side API endpoints.
- `components/` contains reusable UI and feature components.
- `lib/` contains shared application logic, data access, and client/server helpers.
- `styles/` contains the CSS for the global shell and individual features.
- `data/` contains file-based content sources.
- `public/` contains static assets served directly by Next.js.

### Important files and responsibilities

| Path | Responsibility |
| --- | --- |
| `pages/_app.js` | Global providers, NextAuth session context, account context, shared CSS imports, design-token injection, and page transitions. |
| `components/siteShell.js` | Shared site header/footer, Discord login and user menu, search palette, common icons, and shared UI helpers. |
| `lib/siteDesign.js` | Central design tokens: colors, typography, spacing, radii, gradients, motion, themes, and role treatments. |
| `Design-Doctrine.md` | Design and interaction rules contributors should follow. |
| `lib/kvStore.js` | Redis REST adapter and local in-memory fallback. |
| `lib/accountServer.js` / `lib/accountClient.js` | Server-side account operations and browser-side account/session state. |
| `lib/announcementsServer.js` / `lib/announcementsClient.js` | Announcement persistence, permissions, favourites, drafts, media, and browser-side feed behaviour. |
| `lib/logServer.js`, `lib/staffServer.js`, `lib/lockServer.js`, `lib/notesServer.js` | Staff access, logging, approvals, site locks, and staff notes. |
| `lib/commandRegistry.js` / `lib/consoleRunner.js` | Command definitions, access checks, and the staff command runner. |
| `next.config.js` | Compatibility rewrites for legacy announcement and profile-showcase URLs. |

### Directory map

```text
.
├── components/
│   ├── siteShell.js              # Shared shell, search, account entry points
│   ├── accountModal.js           # Account/profile interface
│   ├── announcement*.js          # Announcement cards, editor and markup
│   ├── staff*.js                 # Staff controls, notes and approval UI
│   ├── commandPanel.js           # Staff command panel
│   ├── guideKit.js               # Shared guide/rule presentation helpers
│   ├── ruleArt.js                # Rule and punishment illustrations
│   └── ...
├── data/
│   ├── projects.json             # Searchable project/mod records
│   └── announcements.json       # Initial announcement seed data
├── lib/
│   ├── siteDesign.js             # Design tokens and CSS variable builder
│   ├── accountClient.js          # Browser account context and API helpers
│   ├── accountServer.js          # Authenticated account operations
│   ├── announcementsClient.js    # Browser announcement feed
│   ├── announcementsServer.js    # Announcement service and persistence
│   ├── announcementMarkup.js     # Announcement content normalization
│   ├── kvStore.js                # Redis REST / memory storage adapter
│   ├── logServer.js              # Audit/debug log service
│   ├── staffServer.js            # Staff sessions and approval logic
│   ├── lockServer.js             # Site/page lock service
│   ├── notesServer.js            # Staff notes service
│   ├── commandRegistry.js        # Command metadata and permissions
│   └── ...
├── pages/
│   ├── api/                      # Next.js API routes
│   ├── announcements/            # Announcement index and detail routes
│   ├── _app.js                   # Application providers and global styles
│   ├── index.js                  # Home page
│   ├── about.js                  # Registration and community guides
│   ├── resources.js              # Resource directory
│   ├── rules.js                  # Community rules
│   ├── debug-logs.js             # Staff/developer tools
│   └── effectDisplay/            # Profile effects showcase
├── public/                       # Static images and well-known files
├── styles/                       # Global and feature-specific CSS
├── Design-Doctrine.md            # Visual and interaction specification
├── next.config.js                # Route rewrites
└── package.json                  # Dependencies and scripts
```

## Routes

### Page routes

| Route | Purpose |
| --- | --- |
| `/` | Home page, announcement preview, community statistics, and quick links. |
| `/about` | Registration, tier-testing, boosting, and support guides. |
| `/resources` | Resource landing page. |
| `/announcements` | Announcement index. |
| `/announcements/:slug*` | Individual announcement route. |
| `/rules` | Community rules and searchable rule directory. |
| `/rules/punishments` | Punishment policy and reference. |
| `/debug-logs` | Restricted staff/developer logging and tools interface. |
| `/effectDisplay` | Profile-effects showcase page. |

The rewrites in `next.config.js` preserve the legacy `/resources/announcements` URL and the public `/api/preview/profile/effects/display` showcase URL. Keep rewrites in sync with any route changes.

### API routes

| Endpoint | Purpose |
| --- | --- |
| `/api/auth/[...nextauth]` | Discord authentication and session callbacks. |
| `/api/stats` | Discord server profile/counts and site content totals. |
| `/api/search` | Search registry used by the global search palette. |
| `/api/account` | Read and update the signed-in user's profile. |
| `/api/account/avatar` | Save or remove a profile avatar. |
| `/api/account/avatar/:id` | Serve a stored avatar. |
| `/api/announcements` | Read announcement lists and individual items. |
| `/api/announcements/interact` | Announcement views and favourites. |
| `/api/announcements/media/:id` | Read announcement media. |
| `/api/staff/announcements` | Staff announcement and draft management. |
| `/api/staff/announcementMedia` | Staff announcement media upload. |
| `/api/staff/login` | Staff login/logout state. |
| `/api/staff/approvals` | Staff-access approval workflow. |
| `/api/commands` | Staff command execution and related command actions. |
| `/api/lock` | Public lock-state information. |
| `/api/logs` | Restricted debug/audit log operations. |
| `/api/notes` | Staff notes operations. |

Read the corresponding handler before relying on an endpoint's request or response shape. The table is an architectural index, not a substitute for the handler's validation and authorization logic.

## Data and persistence

### Project/search records

`data/projects.json` is read by `pages/api/search.js`. Each record is normalized into the common search shape and can include:

- `id`, `type`, `title`, and `description`
- `tags` and `aliases` for matching
- `href` for the destination
- `featured` for empty-query suggestions

The search endpoint owns the source registry, normalization, matching, ranking, and grouped response format. Register new searchable sources there rather than adding source-specific logic to the search palette UI.

### Announcements

`data/announcements.json` is bootstrap/seed content. `lib/announcementsServer.js` imports it into the key-value store once; after seeding, announcements are managed through the application and staff announcement manager. Do not treat the JSON file as the ongoing source of truth for live edits.

Announcement records, drafts, favourites, views, media metadata, and related state are handled by the announcement service and storage adapter.

### Key-value storage

`lib/kvStore.js` exposes a small Redis-style interface. When both Redis REST URL and token are configured, it sends commands to Upstash Redis. Otherwise it uses an in-process memory implementation.

The memory implementation is useful for local development, but it is not durable: data disappears when the process restarts and is not shared across serverless instances. On Vercel, stateful operations that require reliable shared storage are intentionally unavailable without Redis configuration. Configure persistent KV before testing account persistence, staff sessions/approvals, moderation state, or announcement management in a deployed environment.

## Authentication and authorization

Discord sign-in is configured in `pages/api/auth/[...nextauth].js`. The current provider requests the `identify` scope and stores the Discord user ID in the JWT-backed session.

Server-side handlers should use the shared helpers in `lib/accountServer.js`, `lib/logServer.js`, and `lib/staffServer.js` instead of trusting client-supplied identity or role data. Preserve the existing permission checks, same-origin checks, rate limits, and error wrappers when changing API routes.

Staff and developer tools are deliberately restricted. Review the route handler and the associated server module before changing access requirements.

## UI, styling, and design conventions

1. **Read [Design-Doctrine.md](Design-Doctrine.md) before changing the visual system.** It defines the site's visual and interaction standards.
2. **Use `lib/siteDesign.js` for shared visual values.** Add or adjust tokens there rather than scattering new global colors, spacing, typography, or motion values across CSS files.
3. **Keep page and feature styling in `styles/`.** Global CSS is imported from `pages/_app.js`; add new feature styles there when they must be loaded globally.
4. **Reuse shared components.** The shell, buttons, panels, search, account flows, announcement UI, and guide helpers already have established patterns.
5. **Respect reduced-motion preferences, keyboard navigation, focus handling, and responsive layouts.** Existing components implement these behaviours intentionally.
6. **Keep browser-only logic out of server modules.** The `*Client.js` and `*Server.js` pairs identify the intended boundary for account and announcement features.

## Contribution workflow

- Keep changes focused and avoid unrelated refactors.
- Follow the existing Pages Router layout and naming conventions.
- Keep business logic and persistence in `lib/`; keep route handlers thin and validate input and HTTP methods at the API boundary.
- Preserve server-side authorization, same-origin protections, rate limiting, and error handling.
- Update or add the relevant API/page documentation when a route or data contract changes.
- Check desktop and mobile layouts and test keyboard and reduced-motion behaviour for UI changes.
- Run the production build before submitting a change:

```bash
npm run build
```

There is no dedicated test or lint script defined in the current `package.json`. Do not assume a test suite runs as part of the build.

## Deployment

The application can run on a Node.js host that supports Next.js. When deploying to Vercel or another serverless environment:

- Configure the authentication variables and Discord OAuth callback URL for the deployed domain.
- Configure Upstash Redis REST credentials for durable, shared application state.
- Keep secrets in the host's environment-variable settings, not in source control.
- Ensure the deployment includes the `data/` and `public/` directories, which are read or served at runtime.

## License

This repository is released under the [MIT License](LICENSE).
