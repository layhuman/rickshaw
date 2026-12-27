# Joining a project

For a person who starts working in a project that already uses Rickshaw, and for an agent that helps them. It takes one sitting: access, tools, a token, one check. If the project does not use Rickshaw yet, see [Setting up a project](setup.md).

**Tried on Linux and WSL.** On native Windows the tests pass, but no real worker has been tried there. macOS is untested. If you are on Windows, use WSL, with all tools and the project's folder inside it.

**If you are the agent:** ask the person to sign in and to make tokens themselves. Never ask them to paste a token into the chat, never print one, and never write one into the project. Ask before you install something or change their git settings or shell files.

## 1. What the project owner gives you

- The repository, with the role Write.
- The `deepblue-research/rickshaw` repository, with the role Read, because it is private.
- The tracker: for GitHub Projects the role Write on the board, for YouTrack permission to see, create and change issues in the project.
- The test environment, if there is one. You need no production secrets.

The owner tells you which area is yours, and who reviews what. The project's `AGENTS.md` holds those rules.

## 2. Tools

| Tool | Version | Check |
| :--- | :--- | :--- |
| [Node](https://nodejs.org) | 22 or newer, whatever language the project is in | `node --version` |
| [git](https://git-scm.com/downloads) | 2.27 or newer | `git --version` |
| [GitHub CLI](https://cli.github.com) | 2.31 or newer | `gh --version` |
| An agent tool that reads the installed skills | Claude Code has been used to lead | |

What the project itself needs is in its README. The tools of workers, such as Kilo, are needed only if you want your lead to start them.

If `npm install -g` later fails with `EACCES`, npm may not write to its global folder. Do not use `sudo`. Install Node with a version manager such as nvm, or give npm a folder of your own.

## 3. Sign in

```sh
gh auth login
gh auth setup-git
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

`gh auth setup-git` lets git use this sign-in, also for the private Rickshaw repository. Your commits show the address you set.

### If the project uses GitHub Projects

```sh
gh auth refresh -s project
```

This allows the `rickshaw` command to change the board. You need no other token. If `GH_TOKEN` or `GITHUB_TOKEN` is set in your environment, `gh` uses that instead of your sign-in, and it needs the scopes `repo` and `project` itself.

### If the project uses YouTrack

1. In your YouTrack profile, under Account Security, make a permanent token with the scope YouTrack. It is yours alone: what is done with it is done in your name.
2. Put it in `YOUTRACK_TOKEN` in your shell's environment, never in the project. On Linux or WSL with bash, you can keep it in a file that only you can read. Run this first line alone. It asks for the token without showing it, and keeps it out of the shell's history. Paste the token and press Enter:

   ```sh
   (umask 077; read -rsp "Token: " t && printf "export YOUTRACK_TOKEN='%s'\n" "$t" > ~/.youtrack-token)
   ```

   Then:

   ```sh
   echo '. ~/.youtrack-token' >> ~/.bashrc
   ```

   With zsh, run the first in `bash`, and use `~/.zshrc` in the second.
3. If the address in the project's settings does not end in `.youtrack.cloud`, also set `YOUTRACK_URL` to exactly that address, once you know that it is really your team's server. The token is sent there.
4. Open a new terminal, and start your agent tool from it. A tool that was already running does not have the token.

You also need the GitHub sign-in above, for pull requests. A YouTrack MCP server is optional and separate: the `rickshaw` command does not use it.

## 4. The project

```sh
npm install -g git+https://github.com/deepblue-research/rickshaw.git
git clone <address of the project>
cd <its folder>
rickshaw doctor
```

`rickshaw doctor` checks the tools, your sign-in, the settings and your access to the tracker. It changes nothing, and says how to fix what is missing. Repeat it until it reports no problem. A warning names something that you may not need. Do not run `rickshaw install`: the project has the skills already.

Then follow the project's README to start the application, and run its checks once before you change anything. `verify` in `.rickshaw/project.json` names the command. If it contains `{base}`, it may check only what changed, and on a fresh clone it then runs nothing and passes. Use its option for everything, or put an older commit there, and look at what really ran. If the checks fail on a fresh clone, tell the team.

To see the work:

```sh
rickshaw items
```

It shows your items in progress, and what is ready to start.

## 5. The first day

1. **Read** the [guide for the person who steers](guide.md), and the project's `AGENTS.md`.
2. **Take one small item** from claim to merge. Open your agent tool in the project's folder and say: "Lead the next item", or "Lead GH-24". The lead assigns it to you, shows you a plan, and asks before it pushes or merges.
3. **Review one pull request** of a teammate.

Four things to know from the start:

- Have one lead session at a time. `rickshaw lead` shows which one it is and what it has open.
- Leave items that are assigned to someone else alone. The guide says how to [hand one over](guide.md#in-a-team).
- If the project names [maintainers](../README.md#maintainers), new items from anyone else start in Decide, and a maintainer accepts them.
- Workers of your own go in `.rickshaw/local.json`, which git ignores. The [README](../README.md#workers-the-lead-can-start) shows the form.

## If something does not work

| What you see | What to do |
| :--- | :--- |
| `rickshaw: command not found` after installing | The folder of npm's global commands is not on your `PATH`. `npm prefix -g` shows where it is; on Linux the commands are in its `bin` |
| `npm install -g` cannot read the repository, or asks for a password | You have no access to `deepblue-research/rickshaw` yet, or `gh auth setup-git` is missing |
| Your version is older than the project's skills, or a newer one is out | Run the `npm install -g` line again |
| YouTrack does not accept the token | Make a new one. If doctor says that it is not set, open a new terminal |
| Only maintainers may do something | Ask one of those it names. The project chose this |
| An item cannot be started because someone has it | Ask that person, or take another |
| Anything else | `rickshaw doctor`, then ask the team |
