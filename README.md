<p align="center">
  <a href="https://cowoo.dev/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/github-cover-dark.png">
      <source media="(prefers-color-scheme: light)" srcset="./docs/assets/github-cover-light.png">
      <img src="./docs/assets/github-cover-light.png" width="880" alt="Cowoo — Your assistant Woo, and your AI team.">
    </picture>
  </a>
</p>

<p align="center">
  Woo keeps track of your work and learns how you like things done, while your specialist teammates get tasks done side by side.
</p>
<p align="center">
  Pronounced <strong>KOH-woo</strong> (/ˈkoʊ.wuː/), inspired by <em>coworker</em>.
  <a href="https://cowoo.dev/cowoo-pronunciation.mp3">🔊 Listen</a>
</p>
<p align="center">
  <a href="https://cowoo.dev/">Download</a> ·
  <a href="#get-started">Get started</a>
</p>

Cowoo brings AI agents like Claude Code and Codex into a shared workspace on your Mac, pairing **Woo**—your personal assistant across all projects—with a team of specialists for every project. Ask Woo to track progress and surface decisions, give each teammate a role, start a conversation for a task, and review the work alongside the chat. You can start with one agent app and use it for several roles, or choose a different one for each teammate.

<p align="center">
  <img src="./docs/assets/hero-window.png" width="880" alt="Cowoo app window: a task chat with Research and Product agents beside a launch plan document">
</p>

## What you can do

- **Work with Woo, your personal assistant.** Start your day with Woo—ask what's moving, what needs your call, or hand off something you don't want to forget. Woo checks in with your teams quietly in **Today** and **Follow-ups** and brings back just what matters. Over time, **About me** learns how you like things done, and you can read, correct, or keep anything private between you and Woo—or choose to share it with your Leads or everyone. Connect Feishu / Lark to reach Woo or your teams from chat.
- **Give your project an expert team.** Ask the project Lead to look over your folders and suggest roles, or set up your own: a researcher, a writer, a developer, a reviewer. Each teammate owns an area of the project and can run on a different agent.
- **Work in parallel.** Assign a request to several teammates and they start at the same time. Only the teammates you assign wake up. They can hand work to one another with a summary and file links, and Cowoo pauses to check with you if two agents go back and forth for too long.
- **Know who produced what, and ask them.** Switch Changes to By Agent to see what each teammate changed. Select lines, a file, a folder, or everything one agent changed, and ask: the question goes to the agent that wrote it, with your selection attached. Per-agent review works in Git-tracked folders.
- **Develop specialists who know your project.** Keep assigning related tasks to the same agent so it builds expertise in that area. It keeps notes on your conventions, decisions, and pitfalls and applies them in future tasks. Use `/learn` to have it study a specific area or catch up after a big change.
- **Point at what you mean.** Preview your app or any web page in the built-in browser and select an element to send it to an agent with its details and a screenshot. Agents can open pages, click through them, and read the console, within the site permissions you set.
- **Ask from any app on macOS.** Press `⌥ Space` or set a custom shortcut in Settings → Integrations → Screen Snap & Ask. Snap to an element, drag to select an area, or take a scrolling screenshot (macOS 14+). Ask a project agent or post to a thread in a floating chat that syncs with the main window. Cowoo detects elements locally and attaches only your selection when you send.
- **Schedule recurring work.** Assign a recurring task to a specific project agent. For example, have Operations send a weekly digest, or have your reviewer summarize open pull requests each morning.
- **Ask about progress.** In a direct chat, ask any teammate how its tasks are going, or have the Lead check progress across the project and route the next step.
- **Run tasks side by side.** In Git projects, give a task its own Git worktree to keep your main checkout available.
- **Bring earlier conversations along.** Browse supported sessions from Codex, Claude Code, Cursor, and Antigravity, then reference a conversation in a new Cowoo task.

## Get started

1. Download Cowoo for [macOS](https://cowoo.dev/) or try the [Windows 10/11 x64 preview](https://cowoo.dev/windows/).
2. Install a supported AI agent app and sign in if it requires an account. Cowoo works with Claude Code, Codex, Antigravity, Cursor CLI, OpenCode, and other supported tools. Check what Cowoo detects under **Settings → Agent Engines**.
3. Set up Woo in a minute, then create a project, link the folders you want to work in, and start with the project Lead or an agent of your choice.

Cowoo keeps project settings, conversation history, your personal profile and preferences, and agent memory on your device. Your agent apps use their existing sign-ins. Builds with usage reporting configured enable it by default. You can turn it off during onboarding or in Privacy & Diagnostics.

## Contributing

Report a bug or suggest an improvement in [GitHub Issues](https://github.com/jas0ncn/cowoo/issues).

To run Cowoo locally, use macOS, Node.js 24 or later, and the pnpm version in `package.json`. Run these commands from the repository root.

```bash
pnpm install
pnpm dev:desktop
```

For development setup, checks, and pull requests, see the [contribution guide](CONTRIBUTING.md).

To build an unsigned internal Windows x64 installer on Windows, install Node.js 24 or later and the pnpm version in `package.json`, then run `pnpm install` and `pnpm dist:win`. The output is in `apps/desktop/dist/`. See the [Windows release procedure](docs/WINDOWS_RELEASE.md) for signing and update distribution.

The Windows setup wizard lets you choose the program location. Cowoo uses `%LOCALAPPDATA%\Cowoo\desktop` and `%LOCALAPPDATA%\Cowoo\daemon` for user data. `COWOO_HOME` can override the daemon folder. Upgrades and silent uninstalls preserve data. Interactive uninstall offers separate confirmation to remove the default user data after verifying ownership. Cleanup preserves Git repositories and worktrees while removing other Cowoo data.

On Windows and macOS, use **Settings → Agent Engines → Install** to download a built-in CLI. Cowoo stores managed engines in the `engines` subdirectory of the daemon data directory. Sign in to the engine separately if its provider requires an account.

## License

Cowoo is released under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for copyright information.

Official releases are available from [cowoo.dev](https://cowoo.dev/). Please identify modified builds as unofficial and use the Cowoo name to credit the original project. Section 6 of the license describes the permitted use of project names and marks.
