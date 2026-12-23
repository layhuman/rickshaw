# Guide for the person who steers

You decide what gets built, and you judge the result. Agents do the rest. This guide shows what that is like, and what to look at when an agent asks you to decide.

It assumes that Rickshaw is set up in your project. If it is not, start with the [README](../README.md#set-up).

## The words you need

- **Item:** one piece of work, such as a feature or a bug. It is an issue in your tracker (GitHub Projects or YouTrack) with an ID such as `GH-24`.
- **Lead:** the agent session you talk to. It plans the item with you, reviews the work and opens the pull request. Have only one lead at a time. Nothing checks this, so it is up to you.
- **Worker:** another agent session that builds one **part** of an item, in its own folder, on its own branch. Many items need no worker.
- **Item file:** `docs/items/GH-24.md`, unless your project keeps them elsewhere. It holds the scope, the plan and the outcome, so a new session can continue where an old one stopped.

An item moves through these statuses:

| Status | Meaning |
| :--- | :--- |
| Decide | Someone has to answer a question first |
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

**Choose.** The lead shows the items you have in progress, then the next ones by priority, and asks which to take. You pick `GH-24`, "Show the delivery cost in the basket". The lead assigns it to you, sets it to Doing and creates its branch. If you know what you want, say "Lead GH-24" instead.

**Plan.** The lead reads the code and asks what the item leaves open: "What should the basket show before the customer has entered an address?" You answer. It then shows you a plan: what will change, how anyone can tell that it is finished, and who builds what. Here it suggests one worker for the calculation and one for the page. **You approve the plan, or change it.** No code is written before that.

**Build.** The workers start, and you can do something else. The lead comes back when it needs you, for example because a worker has a question it cannot answer. It reviews each part when it is ready, and sends it back if something is wrong.

**Test.** The lead puts the parts together, runs the checks and goes through the acceptance checks. It tells you what it could not confirm. Try the result yourself now.

**Push.** The lead asks whether it may push and open the pull request. **You approve, or say what is wrong.** The item is then In Review.

**Merge.** The lead fixes what the automatic checks and the reviewers find. **You merge the pull request, or tell the lead to.** Then say "GH-24 is merged". The lead asks whether to delete the branch on the server too, cleans up, and sets the item to Merged.

**Next.** Start the next item in a new session. A fresh session works better than a long one.

**If you stop half-way,** say "Continue GH-24" in a new session tomorrow. It reads the item file and the state of the parts. Before you close a session, ask the lead to commit its work and write down anything the next one must know.

### In a team

The day is the same, with these differences:

- **Each person has their own lead** and their own items. Starting an item assigns it to you, and Rickshaw refuses to start an item that is assigned to someone else.
- **To hand an item over,** the first person pushes its branch and removes themselves from it in the tracker. The second person tells their lead to continue it. Work that was not pushed stays behind on the first person's computer, unfinished parts included.
- **Someone else may have to review.** Who may approve and merge what is written in your project's own rules, usually `AGENTS.md`. Rickshaw does not enforce it.
- **Do not start too much.** When several pull requests wait for review, reviewing one helps the team more than starting another item.

## Writing a good item

To add work, describe it in your own words: "Add this to the tracker: ...". The agent looks for duplicates, asks what is unclear, and shows you the items before it creates any. You can also write an issue yourself.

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
- **It fits in one pull request.** If not, ask for it to be split.
- **It says what is risky,** and what has to be done first.

You need not say how to build it. If you do not know the answer to an important question yet, add the item as Decide, with the question in it.

The order of work is yours too. On GitHub Projects it is the order of the cards on the board. In YouTrack it is the Priority field.

## Choosing how to work

### Live or planned

You choose for each item, and you can switch at any time.

| | Live | Planned |
| :--- | :--- | :--- |
| Good for | Things you judge by looking: layout, texts, small fixes | Things you can describe beforehand, larger work, risky work |
| What you do | Watch the running application and say what to change | Approve a plan, then judge the result |
| Who writes the code | The lead | Workers, or the lead if it is small |
| Say | "Lead GH-24. I want to do it live." | "Lead GH-24." |

In live mode the lead does not get to review its own code: a fresh session or subagent does that before the push. Expect it, and do not skip it.

For a change of a few lines you may need no item at all. Your project's rules say how such changes are made.

### Which worker

The lead suggests a worker for each part. Your settings name the workers it can start itself.

| The part | Who builds it |
| :--- | :--- |
| Mechanical changes, simple tests, documents | A small, cheap model |
| Well described, and similar code exists already | A mid-size model |
| Risky, or still unclear | The lead, or a worker of the same kind |

More workers are not always faster. Splitting helps only if the parts can be built at the same time without changing the same files. One item can have at most three parts under way, unless your settings say otherwise.

You can also use a tool that the lead cannot start. The lead then gives you a prompt to paste, and tells you which folder to open.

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

If the answer to a question is no, say what is wrong and let the lead deal with it. You do not have to explain how.

## Following the workers

You need not watch. The lead waits for the workers and tells you when something happens. If you want to look, open a terminal in the project:

- `rickshaw status GH-24` shows the state of each part: `running`, `ready` for review, `blocked`, or `landed`, which means merged into the item's branch.
- `rickshaw watch GH-24` shows what the workers that the lead started are doing, as it happens. Ctrl+C stops watching, not the workers.

For a worker you started with a pasted prompt, look in its own window.

### When one is stuck

| What you see | What it means | What to do |
| :--- | :--- | :--- |
| `blocked`, with a question | The worker needs a decision | Answer the lead, not the worker. The lead passes it on |
| `blocked`, "stopped without a signal" | A worker the lead started has ended early. It may have used up its quota, crashed, reached its time limit, or been refused a command | Ask the lead to read its log and tell you why. It can start the worker again, or another one |
| `running`, but the pasted worker's window is idle | It stopped and forgot to say so. Rickshaw cannot notice this | Tell it to finish with `rickshaw done`, or to ask with `rickshaw blocked "<question>"`. If the window is gone, tell the lead |
| `running` for a long time | It may be working, or going round in circles | Look with `rickshaw watch`. If it repeats itself, tell the lead |
| The same part fails review twice | The brief is unclear, or the work is too hard for that model | The lead tells you. Let it use a stronger model or take the part over, and ask whether the brief was the problem |

No command stops a worker that the lead has started. It ends by itself, or at its time limit: 60 minutes, unless your settings say otherwise.

If the lead itself seems lost, open a new session and say "Continue GH-24". Close the old one first, so that there is still only one lead.

## Ideas, experiments and releases

**Ideas.** If you are not sure that something is worth building, say "I have an idea: ... What do you think?" The agent looks for reasons against it as well as for it, and recommends one of four things: build it, try it out, wait, or drop it. You decide, and it writes the decision down.

**Experiments.** If you have to see something to judge it, say "Let's try whether we can read scanned PDFs." An experiment needs no item, no plan and no full tests, and it is never merged itself. If it is good, an item can continue from its code, and that item adds the tests and the review that were skipped. If it is not, you have learned that cheaply.

**Releases.** Merged does not mean released. Rickshaw does not release anything, it only records it. After a release, say "Version 1.4 is live. Update the tracker." The agent shows which items that version contains and asks before it changes them. Live also closes the issue. If something does not work after the release, say so, and that item is left out.

## If you remember only five things

1. Spend your time on the item and the plan. That is where you save the most.
2. Try the result yourself before you approve the push.
3. Have one lead at a time, and talk to the lead, not to the workers.
4. Say when you have merged and when you have released. Nothing notices it for you.
5. Start each item in a new session.
