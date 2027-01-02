# Guide for the person who steers

Rickshaw is a way of building software with AI agents. You decide what gets built, and you judge the result. Agents do the rest. This guide shows what that is like, and what to look at when an agent asks you to decide.

It assumes that Rickshaw is set up in your project. If it is not, start with [Setting up a project](setup.md). If you are new to a project that uses it, first follow [Joining a project](joining.md).

## The words you need

- **Item:** one piece of work, such as a feature or a bug. It is an issue in your tracker (GitHub Projects or YouTrack) with an ID such as `GH-24`, or `SHOP-24` in YouTrack.
- **Goal:** an outcome that several items serve, such as "V1 runs on Azure". It is optional. Nobody builds a goal itself: they build its items.
- **Lead:** the agent session you talk to. It plans the item with you, reviews the work and opens the pull request. Each person has only one lead at a time. The newest one counts. If you forgot an older session, the new one tells you which items are still open from it. See [several sessions open](../README.md#several-sessions-open).
- **Worker:** another agent session that builds one **part** of an item, in its own folder. The lead describes the part in a **brief**. When the worker is finished or has a question, it runs a command that tells the lead: its **signal**. Many items need no worker.
- **Item file:** `docs/items/GH-24.md`, unless your project keeps them elsewhere. It holds the scope, the plan and the outcome, so a new session can continue where an old one stopped.
- **Acceptance checks:** the list in the item file that says how anyone can tell that the item is finished.

And four words from git, which keeps the versions of the code:

- **Branch:** a separate line of work. Nothing on it changes the product until it is merged into the main branch.
- **Commit:** a saved step on a branch. Until it is pushed, it is only on this computer.
- **Push:** sending commits to the server, where others can see them.
- **Pull request:** the proposal to merge a branch, where others can review it.

An item moves through these statuses:

| Status | Meaning |
| :--- | :--- |
| Decide | Someone has to answer a question, or accept the item, first |
| Todo | Ready to start |
| Doing | Someone is working on it |
| In Review | Its pull request is open |
| Merged | On the main branch, but not released |
| Staged | On the test environment, if the project has one |
| Live | Released |
| Dropped | Will not be built |

Your board may use other names for them. Rickshaw changes a status only when someone runs a command, which is usually the lead. Merging a pull request does not change it, so tell the lead when you have merged.

## A day with Rickshaw

You work on a web shop. Open a session of your agent tool in the project and say what you want:

> Lead the next item.

**Choose.** The lead shows the items you have in progress, then the next ones by priority, and asks which to take. You pick `GH-24`, "Show the delivery cost in the basket". The lead assigns it to you, sets it to Doing and creates its branch. It then sums up what the item changes and what it does not. If you know what you want, say "Lead GH-24" instead.

**Plan.** The lead reads the code and asks what the item leaves open: "What should the basket show before the customer has entered an address?" You answer. It then shows you a plan: what will change, the acceptance checks, and who builds what. Here it suggests one worker for the calculation and one for the page. **You approve the plan, or change it.** No code is written before that.

**Build.** The workers start, and you can do something else. The lead comes back when it needs you, for example because a worker has a question it cannot answer. After an hour without news, it asks whether the workers are still going. Some tools cannot wait in the background; the lead then asks you to say when a worker has stopped. It reviews each part when it is ready, and sends it back if something is wrong.

**Test.** The lead puts the parts together, runs the checks and goes through the acceptance checks. It tells you what it could not confirm. Try the result yourself now.

**Push.** The lead asks whether it may push and open the pull request. **You approve, or say what is wrong.** Your approval also covers later pushes to the same pull request that fix the automatic checks, deal with review comments within the scope, or bring in changes from the main branch. The lead reports each one. It asks again if the scope or something risky changes, and before it first answers a comment in your name. If you want to approve every push, say so. The item is then In Review.

**Merge.** The lead follows the automatic checks in the background and tells you how they ended. It fixes what they and the reviewers find. **You merge the pull request, or tell the lead to.** Then say "GH-24 is merged". The lead asks whether to delete the branch on the server too, cleans up, and sets the item to Merged.

**Next.** Start the next item in a new session. A fresh session works better than a long one. The lead suggests only items that are already in Todo, never something it proposed itself. The main branch on your computer is brought up to date when an item is finished. If that was not possible, the lead tells you why and what to do.

**If you stop half-way,** first ask the lead to commit its work (saying in the message that it is unfinished) and write down anything the next session must know. If there are uncommitted changes, a new session tells you about them and should ask before it does anything with them. Tomorrow, say "Continue GH-24". The new lead reads the item file and the state of the parts.

### Two items at once

While one item waits for workers, a review or you, the same lead can work on another that has nothing to do with it. Say "Lead GH-31 too". You need no second session and no second copy of the project.

- **Each item has its own folder.** The first stays where it is. The next one gets a folder beside the project, and the lead tells you which. To see where everything is, run `rickshaw lead`.
- **Try one at a time.** Run the application from the folder of the item you want to see, and stop it before you start it for the other. Both use the same local database and services, if you have any.
- **Say which item you mean.** Each has its own plan, its own approvals and its own pull request. A yes for one is not a yes for the other.
- **One does not wait for the other.** While workers build one item, the lead starts or plans the next instead of sitting idle. `rickshaw status` without an ID shows the parts of all items at once and how many part slots are in use, and `rickshaw watch` without an ID follows the workers of all items.
- **Your agent tool may ask for permission** each time the lead works in the other folder. Allow the folder of the worktrees once: in Claude Code, with `/add-dir`.
- **When one is finished,** its folder is removed. The lead first asks whether you need anything in it that git does not keep, such as settings or a local database.

Two are usually enough, because each needs your decisions. Items that change the same files are better done one after the other.

### A monitor and intake session

A lead session focuses on building, and it works best when it is fresh: you start a new one for each item. Keeping a second, read-only session open in the same project folder keeps you connected to the work between items, without interrupting the lead. It does not clash with [several sessions open](../README.md#several-sessions-open), because it never takes the lead.

Set it up by opening another session of your agent tool in the project folder and giving it its role in your first message:

> You are my monitor and intake session in this project. You follow the work, talk with me about ideas and problems, add new work to the tracker, and write the prompts that start my lead sessions. You never take the lead and never change anything: no `rickshaw start` or `rickshaw lead --take`, no editing code, no commits, branches, merges or pushes, and none of `rickshaw part`, `return`, `stop` or `finish`. Start with `rickshaw status` and `rickshaw items`, and tell me where things stand.

What it does:

- **Watches progress** across items and parts, with `rickshaw status`, `rickshaw items`, `rickshaw goals`, `rickshaw lead`, `rickshaw show GH-24`, the item files, the git history and the open pull requests.
- **Talks through ideas, tradeoffs and follow-up work** with you. When an idea is still open, it uses the `rickshaw-idea` skill to weigh it and write down what you decided.
- **Does intake** with the `rickshaw-intake` skill: it turns bugs, feedback and follow-up proposals from lead sessions into well-scoped items in the tracker, looks for duplicates first, and helps you decide their order.
- **Writes the prompt for each new lead session,** so that a fresh lead starts with the right items and constraints.

What it never does:

- **It never takes the lead.** It does not run `rickshaw start` or `rickshaw lead --take`.
- **It never changes anything.** It does not edit code, commit, switch branches, merge or push, and it does not run the commands that change parts or worktrees: `rickshaw part`, `return`, `stop` and `finish`.

When you are about to start a new lead session, ask the monitor to write its prompt. Besides the item IDs to lead, it says:

- **the merge order,** or a shared release, when several items run side by side;
- **how you want to steer:** for example, plan all items together first, give every part to a worker, collect your questions in one go, or flag anything risky;
- **that follow-up work comes back as a proposal,** instead of the lead adding it to an item itself.

For example:

> Lead GH-31, then GH-33. They can merge in that order; they do not share a release. Plan both together first, give every part to a worker, and collect your questions for me in one go. Flag anything risky before it is built. Anything else you notice comes back to me as a proposal, not into these items.

### In a team

The day is the same, with these differences:

- **Each person has their own lead** and their own items. Starting an item assigns it to you, and Rickshaw refuses to start an item that is assigned to someone else.
- **To hand an item over,** the first person pushes its branch and removes themselves from it in the tracker. The second person tells their lead to continue it. Work that was not pushed stays behind on the first person's computer, unfinished parts included.
- **Someone else may have to review.** Who may approve and merge what is written in your project's own rules, usually `AGENTS.md`. Rickshaw does not enforce it.
- **Do not start too much.** When several pull requests wait for review, reviewing one helps the team more than starting another item.
- **Ask on the item.** To ask a teammate something, or to answer, tell your agent. It posts a comment with `rickshaw speak`, and always shows you the exact text and who it mentions first; it never posts progress updates. `rickshaw inbox`, or "What is waiting for me?", shows mentions, answers to your questions and, if you are a maintainer, items to accept. On GitHub, a comment by someone outside the team is marked as such. No comment ever counts as approval to push or merge.

## Writing a good item

To add work, describe it in your own words: "Add this to the tracker: ...". The agent looks for duplicates, asks what is unclear, and shows you the items before it creates any. You can also write an issue yourself. On GitHub, it must then be put on the board as Todo before anyone can start it, which the agent can do for you.

A bad item:

> **Improve the basket**
>
> The delivery cost is confusing. Make it better and more modern.

The lead has to guess what is confusing. Nobody can say when it is finished, and "more modern" could change any page.

A good item:

> **Show the delivery cost in the basket**
>
> Customers see the delivery cost only on the last page, after they have entered their card. Support gets several complaints a week about it. Show it in the basket, under the subtotal.
>
> Finished when:
>
> - the basket shows the delivery cost for the customer's country;
> - without a known country, it shows "from €4.90" and says that the address decides;
> - an order over €50 shows "Free delivery";
> - the basket and the last page always show the same amount.
>
> Not part of this: changing the prices, or delivery on a chosen day.
>
> Depends on nothing. Does not touch payment or the database.

What makes the difference:

- **It says why.** The agent can then make small decisions the way you would.
- **Someone can check it.** Each line under "Finished when" is either true or not.
- **It says what is left out,** so the work does not grow.
- **It fits in one pull request.** An item is one pull request, not one commit: small related changes belong together in one item, and only work too large for one pull request is split.
- **It says what is risky,** and what has to be done first.

You need not say how to build it. If you do not know the answer to an important question yet, add the item as Decide, with the question in it. It cannot be started yet. When you know the answer, tell the agent: it records the answer and moves the item to Todo.

If your project names [maintainers](../README.md#maintainers), only they accept work. Anyone else's items start in Decide, and a maintainer moves them to Todo or drops them.

The order of work is yours too. On GitHub Projects it is the order of the cards on the board. In YouTrack it is the Priority field. New items may not land where they belong, so say where they go: "Put GH-24 above GH-19". The agent runs `rickshaw prioritize`, which on YouTrack sets the Priority of the first item. Where your project names maintainers, only they can. You can also move cards or set the field yourself.

### Group items under a goal

When several items serve one outcome, a goal shows how far along it is. Ask the agent to create one, or to add an item under it. `rickshaw goals` shows the open goals with their progress.

Name them differently, so that nobody mixes them up:

- a goal names an outcome: "V1 runs on Azure";
- an item starts with a verb: "Host the agent on Azure".

An item without a goal is fine. Do not invent a goal only to have one. When the outcome is reached, tell the agent to set the goal to Live, because that does not happen by itself.

### Problems found along the way

While one item is being built, you or an agent will notice other problems. They do not go into the item you are working on, because it would grow and never finish.

1. **First, note it** in the item file, so that it is not forgotten when the session ends.
2. **Then add it to the tracker,** as Todo if it is clear, or as Decide if something has to be answered first. Say "Add these to the tracker". You approve the list before anything is created. The text says which item the problem was found in and why it matters. If the project has maintainers and you are not one, it goes to Decide until one of them accepts it.
3. **Then decide its place** in the order of work. Something urgent can come next, but it is still an item of its own.

There is one exception: if the current item cannot be finished without solving the problem, it belongs to that item. The lead then changes the plan, and you approve the change.

### Does it need an item at all?

Not if it is small, clear and not risky, such as a wrong label or a simple bug. Say "Change this directly, without an item". The agent makes the change on a small branch, checks it, shows it to you, and asks before it commits, unless your project's rules let it commit without asking. A change in behaviour also gets a fresh review. You approve the push and the merge as always. If the change turns out to be larger than it looked, the agent says so and suggests an item.

### Does it need an idea stage first?

Usually not. It depends on what is still unclear:

| What is unclear | Where it is settled |
| :--- | :--- |
| Whether it is worth doing at all | An [idea](#ideas-experiments-and-releases), before there is an item |
| Whether an approach can work | An [experiment](#ideas-experiments-and-releases) |
| Which behaviour you want | An item in Decide, which cannot start until you choose |
| How to build it | The plan, once the item has started. No code is written before you approve it |

A bug or a clear gap goes straight to the tracker. You still think it through when you approve the plan. If you come to doubt that an item is worth building, say so: it can go back to Decide while you talk it through.

## Choosing how to work

### Live or planned

You choose for each item, and you can switch at any time.

| | Live | Planned |
| :--- | :--- | :--- |
| Good for | Things you judge by looking: layout, texts, small fixes | Things you can describe beforehand, larger work, risky work |
| What you do | Watch the running application and say what to change | Approve a plan, then judge the result |
| Who writes the code | The lead | Workers, or the lead if it is small |
| Say | "Lead GH-24. I want to do it live." | "Lead GH-24." |

The lead may not be the only one to review code it wrote itself, in live or in planned work. A fresh session, or a helper that the lead starts for this, reviews it before the push, with the `rickshaw-review` skill. The same goes for every risky change. Do not skip it.

A small, clear change [may need no item at all](#does-it-need-an-item-at-all). When it is finished, say "Open a pull request for this branch": the same questions and approvals follow as for an item.

### Which worker

The lead suggests who builds each part.

| The part | Who builds it |
| :--- | :--- |
| Mechanical changes, simple tests, documents | A small, cheap model |
| Well described, and similar code exists already | A mid-size model |
| Risky, or still unclear | The lead, or a worker of the same kind as the lead |

More workers are not always faster. Splitting helps only if the parts can be built at the same time without changing the same files. At most three parts can be under way, in all your items together, unless your settings say otherwise.

A worker is started in one of three ways. It matters later, because Rickshaw can follow only the first kind:

- **From the settings.** The lead starts a worker that is named in your project's [settings](../README.md#workers-the-lead-can-start). Each of these does one part at a time, whichever item it belongs to, unless the settings say otherwise.
- **By the lead's own tool.** Some agent tools can start helpers of their own. Ask the lead how they are doing.
- **By you.** The lead gives you a prompt to paste into another tool, and tells you which folder to open. You get a new prompt to paste each time the lead answers a question or sends the part back.

## What to look at when you approve

You need not read every line of code. Look at what only you can judge, and ask about anything you do not understand. "Explain this without technical words" is a good question.

**A plan.** Mistakes are cheapest to fix here, so take your time.

- Does it solve the problem you have, and nothing more?
- Would you be satisfied if every acceptance check were true? What is missing?
- Is each check something a test or a person can confirm?
- Does it touch something risky, such as payments, sign-in, deleting data or the database? Who reviews that?
- What did the lead assume or decide for you?

**A push.** After this, others can see the work.

- Try the result yourself. Do what a customer would do, and one thing they should not do.
- Which checks ran, and did they pass? What could the lead not confirm?
- Who reviewed the code? It must not be only the session that wrote it.
- Does it contain changes you did not ask for?
- Could it contain a password, customer data or anything else that others must not see?

**A merge.** After this, it is part of the product.

- Have the automatic checks passed on the latest version of the pull request?
- Is every review comment dealt with?
- Has the person your project's rules name for a risky change approved it?
- What happens on a merge in your project? If it releases at once, is this a good moment?

If an answer worries you, say so and let the lead deal with it. You do not have to explain how.

## Following the workers

You need not watch. If you want to look, open a terminal in the project:

- `rickshaw status` shows the state of each part: with an item ID, such as `rickshaw status GH-24`, for that item; without one, across all items at once, saying how many part slots are in use. `running` means only that no signal has come yet. For a worker that Rickshaw did not start, it also says when something last changed in its folder. `ready` means ready for review, `blocked` that the worker needs something, and `landed` that the part is merged into the item's branch.
- `rickshaw watch` shows what the workers from the settings are doing, as it happens: without an ID across all items, or `rickshaw watch GH-24` for one item. Ctrl+C stops watching, not the workers.

For a worker you started yourself, look in its own window.

### When one is stuck

| What you see | What it means | What to do |
| :--- | :--- | :--- |
| `blocked`, with a question | The worker needs a decision | Answer the lead, not the worker. The lead passes it on, or gives you a new prompt to paste if you started the worker yourself |
| `blocked`, "stopped without a signal" | A worker from the settings ended without saying whether it was finished. It may have used up its quota, crashed, reached its time limit, or been refused a command | Ask the lead to read the log and look at what is there already. If the work is finished, the lead can do the last step. If not, it starts a worker again |
| `running`, but nothing happens in the window of a worker you started | The prompt was never pasted, or the worker stopped and forgot its signal. Rickshaw cannot notice this. `rickshaw status` shows only how long ago something last changed, and a worker that is thinking changes nothing | Paste the prompt, or tell the worker to run `rickshaw done` if it is finished and `rickshaw blocked "<question>"` if it is not |
| `running`, but that window is gone | The same | Tell the lead: "The worker of part 1 is gone. Run `rickshaw blocked` in its folder, then send the part back." You get a new prompt to paste |
| `running` for a long time | It may be working, or going round in circles | Look with `rickshaw watch`, or in its window. If it repeats itself, stop it: in its window if you started it, or see below if it is from the settings |
| The same part fails review twice | The brief is unclear, or the work is too hard for that model | The lead tells you. Let it use a stronger model or take the part over, and ask whether the brief was the problem |

To stop a worker from the settings, tell the lead, or run `rickshaw stop GH-24-p1` yourself. Its work stays in its folder. The part then shows as `blocked`, and the lead can start another worker with better instructions. Without that, a worker ends by itself, or at its time limit: 60 minutes, unless your settings say otherwise. The lead may also stop a worker without asking you, and tells you when it does.

If the lead itself seems lost, ask it to commit its work and note where it is, and close it. Then open a new session and say "Continue GH-24". If the new lead reports uncommitted changes, tell it that the old session is closed, and let it show you the changes before anything is committed or removed.

## Ideas, experiments and releases

**Ideas.** If you are not sure that something is worth building, say "I have an idea: ... What do you think?" The agent looks for reasons against it as well as for it, and recommends one of four things: build it, try it out, wait, or drop it. You decide, and it writes the decision down. When it adds a new idea, it also asks about those that have been open for more than 14 days, so that none is forgotten.

**Experiments.** If you have to see something to judge it, say "Let's try whether we can read scanned PDFs." An experiment needs no item, no plan and no full tests, and it is never merged itself. If it is good, an item can continue from its code, and that item adds the tests and the review that were skipped. If it is not, you have learned that cheaply.

**Releases.** Merged does not mean released. Rickshaw does not release anything, it only records it. After a release, say "Version 1.4 is live. Update the tracker." The agent shows which items that version contains and asks before it changes them. If you have a test environment, report a release to it in the same way. Live also closes the issue. If something does not work after the release, say so, and that item is left out.

## If you remember only five things

1. Spend your time on the item and the plan. That is where you save the most.
2. Try the result yourself before you approve the push.
3. Have one lead at a time, also for several items, and talk to the lead, not to the workers.
4. Say when you have merged and when you have released. Nothing notices it for you.
5. Start each item in a new session, unless two are to be under way at once.
