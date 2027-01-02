# Behaviour scenarios

Standard version: 4

The files in this folder specify the intended behaviour of the apps in this repository as Gherkin scenarios, written from the user's point of view. Code and tests implement the scenarios. The platform's own scenarios live in starkeep-core's `scenarios/` folder.

This README has two parts. The project part lists this project's files, actors, tags, test tiers, project lines, defect record and tooling. Section "The standard" holds the common rules of the `write-scenarios` standard. Edit only the project part. A new version of the standard replaces section "The standard" whole and changes the version line above.

## Files

| File | ID prefixes | Covers |
|---|---|---|
| [photos-library.md](photos-library.md) | `PHOTOS-LIB` | Photos on the web: the library grid, selection, the viewer, captions, deleting, and Settings |
| [photos-sharing-and-cloud.md](photos-sharing-and-cloud.md) | `PHOTOS-SHARE` | Albums, public links, what a visitor sees, and cloud-served Photos |
| [photos-people.md](photos-people.md) | `PHOTOS-PEOPLE` | Face recognition, the People view, and sharing names with other apps |
| [photos-import-and-processing.md](photos-import-and-processing.md) | `PHOTOS-IMPORT` | Adding photos, previews, the details read from each file, and processing |
| [photos-mobile.md](photos-mobile.md) | `PHOTOS-MOB` | Photos on the phone: sign-in, the library, the viewer, Settings, sending, albums, and public links |
| [photos-mobile-sync.md](photos-mobile-sync.md) | `PHOTOS-MOBSYNC` | Photos on the phone: camera-roll imports, background backup, the phone's own previews, and updates |
| [todo.md](todo.md) | `TODO` | Todo: teams and their people, who may read and change what, projects, tasks, comments, files, search, and work without a connection |

IDs carry three digits, such as `PHOTOS-LIB-014`.

## Actors

| Actor | Observes |
|---|---|
| member, visitor | What appears on screen, in a browser, on a phone, or later in their files |
| team owner, writer, reader, outsider | What appears on Todo's page, and the answer to each request that the page sends |
| local operator | Admin-web's local sections, command output, and the computer's files |
| cloud operator | The cloud data server's logs and the running deployment |
| app developer | What another app receives from Photos or from the platform |

The roles match starkeep-core's `scenarios/README.md`, section "Actors", and follow its rules for Starkeep's actors.

- **member:** a person who uses Photos on a computer, on a phone, or in the cloud, or who uses Todo. A member needs an account only for cloud Photos, Todo and sync.
- **team owner:** the member who created a team in Todo. The scenarios call this person Sam.
- **writer:** a member whom the team owner gave "Can write". The scenarios call this person Kim.
- **reader:** a member whom the team owner gave "Can read". The scenarios call this person Alex.
- **outsider:** a member who uses Todo and has no right in the team. The scenarios call this person Robin.
- **visitor:** a person outside the deployment, such as someone who opens a member's public link to an album.
- **local operator:** a person with access to a computer's Starkeep install, who installs an app and runs its scripts there.
- **cloud operator:** a person who manages the deployment, its costs and its logs.
- **app developer:** a person who builds another app that reads what Photos shares, such as the names of people.

## Tags

| Tag | Meaning |
|---|---|
| `@local` | The behaviour applies on a member's computer. |
| `@cloud` | The behaviour applies in cloud-served Photos, or in Todo. |
| `@mobile` | The behaviour applies on a phone. |

## Test tiers

| Tier | Command |
|---|---|
| `unit` | `pnpm test`, every package's unit tests, Photos on the phone's Vitest and Jest suites included |
| `integration` | `pnpm test:integration` |
| `e2e` | `pnpm --dir photos test:e2e`, Photos' end-to-end suite against a local data server |
| `aws` | `pnpm --dir photos test:aws`, Photos against a real AWS deployment |
| `android` | `pnpm --dir photos-mobile test:android`, the Android modules' unit tests |
| `todo` | `pnpm --dir todo check`, `pnpm --dir todo walk <browser>` and `pnpm --dir todo walk:typing <browser>`, Todo with the cloud's own code over a database in one process. All three need a built starkeep-core checkout |
| `device-cloud` | `pnpm --dir photos-mobile test:device:cloud`, Photos on an Android emulator against a test cloud prepared for emulators |

## Project lines

| Line | Meaning |
|---|---|

The apps add no project lines.

## Defects

The Linear ticket tracker, team STA, with IDs of the form `STA-nnn`, such as `STA-143`.

## Tooling

- Check: `pnpm check:scenarios` runs `scripts/check-scenarios.mjs`, a copy of the `write-scenarios` checker, with `--known-reds --diff origin/main`, as CI runs it on a pull request. `pnpm check:scenarios:main` runs the copy with `--known-reds`, as CI runs it on main. The copy's first comment line names the amkoller/skills commit that the copy came from. A change to the standard replaces the copy.

## Development rule

A behaviour change starts here.

1. Write or update the scenarios that own the behaviour before writing code.
2. The author, typically an AI agent, judges each scenario's intent by section "Intent rubric". The developer-operator decides every unclear scenario before any code gets written, so no `# Intent: unclear` line remains on the scenarios the change implements.
3. The implementing pull request adds tests for every added or changed scenario and cites them on `# Test:` lines. A scenario whose tests leave a `Then` clause, an environment or a step unasserted carries a `# Coverage: partial.` line.

## Links and notes

- Scenarios here may link to starkeep-core's scenarios by ID, such as ACCESS-034. Core owns every behaviour of the platform, and a scenario of an app states only what the app adds.
- Metadata lines cite only paths inside the repositories. Private notes outside the repositories appear as "developer-operator design notes".

## The standard

### Problems the standard solves

1. Intended behaviour otherwise lives only in code, tests and design notes, and nobody sees where those sources disagree.
2. Readers cannot tell which behaviours are settled, which wait for a decision, and which are accepted for now but meant to change.
3. Readers cannot tell which tests decide a scenario and whether those tests are expected to pass today.
4. Agents and people write the same facts in different syntaxes, so tools and reviewers miss them.

### Scenario shape

Area files hold the scenarios in fenced `gherkin` blocks under `##` or `###` headings. A block may hold one scenario or a whole section.

```gherkin
@cloud @mobile
Scenario: [SYNC-14] An album renamed offline shows the new name on the laptop after the phone reconnects
  # Intent: confirmed
  # Suboptimal: The laptop waits a full sync cycle; a push would show the change at once.
  # Test: packages/sync/__tests__/offline.test.ts › "a rename made offline reaches the other device"
  # Coverage: partial. No end-to-end test drives the phone-to-laptop path.
  # Note: Free-form context.
  Given a member has Photos open on a laptop and on a phone
  And the phone has no network connection
  When the member renames an album on the phone
  And the phone reconnects
  Then the laptop shows the new album name within one sync cycle
```

### IDs

- Every scenario title starts with its ID in brackets: `Scenario: [<PREFIX>-<n>] <title>`. A prefix consists of upper-case letters, digits and hyphens, and starts with a letter.
- Each area file owns the prefixes that the project part's files table lists for the file.
- IDs never change once committed. A removed scenario's ID is never reused.

### Tags

Tags mark categories without values, such as environments. The project part's tags table defines every tag. The standard reserves no tag. Metadata with a value goes on a metadata line, never into a tag.

### Metadata lines

Metadata lines are comment lines between the `Scenario:` line and the first step. They appear in the order of this table. Each line is optional unless the table marks it required. Lines marked repeatable may appear several times.

| Line | Meaning |
| --- | --- |
| `# Intent: confirmed` or `# Intent: unclear` | Required. Whether the intended behaviour is settled. An unclear scenario's open question names the scenario. |
| `# Suboptimal: <what to revisit>` | Behaviour accepted for now and meant to change. Only with `confirmed`. |
| `# Review: <what to review>` | Repeatable, one item per line. Someone wants to look at the behaviour, code or tests again, with no recorded defect and no doubt about intent, such as a suspicion from code reading. |
| `# Out of scope: <date>. <reason>` | The owner left the behaviour out of scope. The tests stay. Gates ignore the scenario. |
| `# Test: <repository path> › "<full test name>"` | Repeatable. A test that decides the scenario. Several tests decide the scenario together. |
| `# Coverage: partial. <what no test asserts>` | The tests leave some `Then` clause, environment or step unasserted. An absent coverage line means the tests assert every `Then` clause. |
| `# Note: <context>` | Repeatable. Anything else. |
| Project lines | Lines the project part defines. Project lines come last. |

Rules for metadata lines:

- A date has the form `YYYY-MM-DD`.
- A test line cites a path from the repository root and the full test name, including the names of enclosing groups, joined as the test runner reports them: with ` › `, as Jest does, or with ` > `, as Vitest does.
- A cited test has a fixed name. No tool can match a test line to a name that the runner fills in from parameters, as in a table-driven test. A table of cases runs inside one test that loops over the cases. A shared suite that runs once per subject, such as once per storage backend, takes a literal title from each caller.
- A metadata line names no question ID and no defect ID. A metadata line may name a scenario ID, a ticket ID, or an ID of the project's system constraints document.
- An owner's confirmation of a scenario's wording lives in the answered question that names the scenario, or in the feature's review file. The scenario keeps `# Intent: confirmed`.
- A defect enters the defect record only after an observed failure, from a test or a recorded run. A suspicion from code reading goes on a `# Review:` line until a test or a run shows the failure.
- Metadata lines never appear above the `Scenario:` line or between steps.

### Tests and known failures

The cited tests and their expected-failure markers state whether the code delivers a scenario's behaviour:

- A cited test without the project's expected-failure marker, such as `test.failing` of Jest, `test.fails` of Vitest or `test.fail()` of Playwright, is expected to pass on the main branch.
- A cited test under the marker is expected to fail today. A comment directly above the marker, or on its line, states the defect in plain words or names the bug's ticket ID, never a defect ID of the defect record. The checker's `--known-reds` option reports a marker that no comment explains, and `--fails-today` lists each scenario that cites a test under the marker, with the comment. Both options read the markers of JavaScript and TypeScript files only. A test in another language, such as one under Python's `unittest.expectedFailure`, states its expectation in its own file, and the checker reports nothing about it.
- A scenario without a `# Test:` line has no test. No line says so.

A fix that turns a known failure's test green removes the marker in the same change, and the scenario leaves the list of `--fails-today`. A test run changes no scenario file. Every run, conclusive or not, gets an entry in the project's run log.

A live check that only a run after the merge can show is a row of the feature's test plan that names the scenario and the issue that tracks the check. Whoever runs the check writes the outcome on the issue, and a failed check files a defect.

### Scenario outlines

A `Scenario Outline` carries one ID and one intent line for all its rows.

### Removed scenarios

A scenario whose behaviour no longer applies, or has no outcome for any actor, gets deleted. The commit that deletes the scenario names its ID. Tests the scenario cited stay as further tests, or go with the behaviour they tested. Git history keeps the removed scenario.

### Point of view

- The project part lists the actors and what each actor observes.
- Every scenario has one actor. The title and every step speak from the actor's side.
- The title states the actor's outcome and never makes a system part its subject. Write "A member cannot see another member's photos", not "The server refuses reads under another member's segment".
- `Given` steps describe the situation as the actor knows it. `When` steps describe what the actor does, never what the system does by itself.
- A `Given` step that introduces a fault, such as damaged data or a wrong change, names the fault's concrete cause, such as an old app version or an interrupted upload. A fault without a cause allows any outcome, so no test can decide the scenario. A scenario whose fault has no nameable cause gets dropped.
- Every `Then` step states an outcome the actor observes. When a behaviour seems to have only an internal outcome, the scenario follows the behaviour to the later point where the actor notices it.
- `Given` and `When` steps name an internal concept only when no description in the actor's terms can express the situation, and then in plain words.
- Another system counts as an actor only in contract scenarios, such as an app developer's view of a platform's interface.
- A behaviour that matters to two actors gets one scenario per actor.
- Scenarios name actors by role and never name a real person.

### Intended behaviour

Scenarios are normative. Every scenario states what the product should do, never what the code does. Intent and implementation are separate concerns: the intent line records whether the intended behaviour is settled, and the cited tests and their expected-failure markers record whether the code delivers it.

- When code, tests and design notes agree, the scenario states that behaviour.
- When the code contradicts clear intent, the scenario states the intended behaviour. The gap becomes a failing test and a defect.
- When the correct behaviour is in doubt, the scenario states the author's best judgment, with `# Intent: unclear` and a question. A scenario never states behaviour its author believes wrong.
- No scenario describes a feature that nobody has started.

### Intent rubric

The author judges intent by the user's interest: what makes sense for the user. Code, comments, tests and design notes inform the judgment, but none of them settles intent alone. A test that pins an odd outcome does not make the outcome correct. A missing design document does not make an obvious outcome doubtful.

A scenario earns `# Intent: confirmed` when the author is confident that the scenario states intended correct behaviour, or when the owner decided the behaviour. Otherwise the scenario is unclear, and the author raises a question for the owner.

An implementation gap, a bug, a missing test or a failing test never makes a scenario unclear. A scenario whose intent is settled stays confirmed however far the code falls short. A question about intent asks which behaviour the user should get. The question's options are alternative behaviours, and its recommendation rests on the user's interest, never on what the code does today or on what a change would cost.

### Granularity and ownership

- One scenario covers one distinct outcome for the actor. Error paths an actor can reach get their own scenarios.
- A `Scenario Outline` groups input variations that share one outcome.
- When the outcome or its tests differ by environment, the behaviour splits into one scenario per environment.
- Each behaviour lives in exactly one area file. Other files link to the owning scenario by ID instead of restating the scenario.

### Files in the scenario folder

| File | Content |
| --- | --- |
| `README.md` | This README: the project part and the standard |
| `<area>.md` | The scenarios of one area |

A repository with a companion pointer line keeps its question record, its defect record and its run log in its folder of the companion repository. A repository without a pointer line keeps them in the scenario folder:

| File | Content |
| --- | --- |
| `questions.md` | Open questions with their scenario IDs and the recommended answer, then answered questions with the answer and its date. The owner review document, outside the repository, holds each question's context, options and full scenarios. |
| `defects.md` | Current defects with their scenarios, unless the project part names a ticket tracker |
| `run-log/<branch>.md` | Every test run of one branch, conclusive or not. `run-log/README.md` holds the format. |
| `run-log.md` | The run log of a project without `run-log/`, or the archive from before the folder |

Each question in `questions.md` has a heading `### <ID>. <question>` under `## Open` or `## Answered`, and names each of its scenarios on a `Scenarios:` line. A new or answered question goes directly after the section's last question about the same area file, the file of the first scenario it names, or to the end of the section when the area has none. Each defect in `defects.md` has a heading `### <ID>. <title>`, a `Scenarios:` line, and an `Observed:` line that names the failing test or the recorded run that showed the failure. A reviewer checks that the `Observed:` line names a real failing test or recorded run.

### Checker

The `write-scenarios` skill's checker validates every area file in the folder:

- the README's version line and its tables
- ID form, uniqueness across the folder, and each prefix's owning file
- the required lines, the line order, and the syntax of every line
- that no line of an older version of the standard remains, with the place of its fact in the message
- tags and project lines against the project part
- that every cited test file exists, and that a JavaScript or TypeScript test file holds every part of the cited test name
- that no fence with an info string opens inside an open Gherkin block

With `--questions [<file>]`, the checker also requires every unclear scenario to have an open question that names it, and every open question to name only scenarios that the folder holds. With `--defects [<file>]`, the checker also requires every defect entry to hold an `Observed:` line and to name only scenarios that the folder holds. Each option reads the file that it names, or by default the file of that name in the scenario folder. With `--known-reds`, the checker reports an expected-failure marker that no comment explains, and with `--fails-today`, the checker lists the scenarios whose cited tests carry the marker. With `--fixed-names`, the checker also reports a cited name that matches only a title that parameters fill in.
