# Hosting KeyQuest on Cloudflare Pages

KeyQuest is a set of static files, so it needs no server, database or environment variables.

## Two builds

| Command | Folder | Levels | Use it for |
|---|---|---|---|
| `npm run build:test` | `dist-test/` | All open | Trying things on your own headset |
| `npm run build` | `dist/` | Lock as usual | The release players use |

Neither includes the Mac piano relay or the headset log: the piano must be plugged into the headset.

## First upload

1. Create a Cloudflare account and sign in to the dashboard.
2. Go to **Workers & Pages**, then **Create application > Get started > Drag and drop your files**.
3. Enter a project name. It becomes the address: `<project name>.pages.dev`.
4. Drag in the whole `dist-test` folder and deploy.

Cloudflare's own steps: <https://developers.cloudflare.com/pages/get-started/direct-upload/>

## Later uploads

Build again, open the project, choose **Create a new deployment**, and drag in the folder.

A project made this way can't be switched to automatic GitHub deployments later; that needs a new project.

## Good to know

- The address is public: anyone with the link can open it. `public/_headers` asks search engines not to list `pages.dev` addresses.
- Players, progress, imported songs and the piano alignment are saved per address. Moving to another address starts fresh.
- `public/assets/404.html` makes a missing file fail properly after an update. Don't add a top-level `404.html`.
- The store release needs a permanent address on your own domain, plus `/.well-known/assetlinks.json`.
