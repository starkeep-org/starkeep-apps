# Todo: teams, projects, tasks, comments, files and search

This file specifies Todo, an app in which people work on tasks together. Each task belongs to exactly one team. The person who creates a team owns it and decides who else can read it and who can also write. A project collects tasks of one team and decides nothing about access. Todo runs in the browser, also on a phone. The browser keeps the tasks of a person, so the daily work goes on without a connection.

The scenario conventions live in [README.md](README.md).

Four people appear in every section, each always in the same role:

- **Sam** is the team owner. Sam created the team "Family".
- **Kim** is a writer. Sam gave Kim "Can write" in "Family".
- **Alex** is a reader. Sam gave Alex "Can read" in "Family".
- **Robin** is an outsider. Robin uses Todo and has no right in "Family".

A "changed request" is one that the person's page does not offer, such as one from a page that the person modified, or from a page that was open before a right ended.

Related files:

- starkeep-core [users-and-access.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md): signing in to cloud apps and staying signed in (ACCESS-034, ACCESS-042, ACCESS-043), who may use an app (ACCESS-264, ACCESS-636), and a deleted account (ACCESS-643)
- starkeep-core [app-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/app-data.md): the entries that the users of an app keep together (APP-DATA-624 to APP-DATA-633), and the size of one entry (APP-DATA-745)

## Opening Todo

```gherkin
@cloud
Scenario: [TODO-001] A member who opens Todo for the first time can add a task at once
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A sign-out, and a new person with the first team on a narrow window"
  # Coverage: partial. No test opens "My tasks" before its first task.
  # Note: The first team belongs to the member, like every team that the member creates.
  Given a member may use Todo and has never opened it
  When the member signs in to Todo
  Then Todo shows one team of the member's own, "My tasks", which says "No tasks"
  And the member can add a task to the team without another step
```

```gherkin
@cloud
Scenario: [TODO-002] A member who opens Todo for the first time in two windows at once gets one first team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check asks the server three times at once. No test opens two windows.
  Given a member may use Todo and has never opened it
  When the member opens Todo in two windows at the same moment
  Then each window shows one team "My tasks"
  And a task that the member adds in one window appears in the other window after it loads again
```

```gherkin
@cloud
Scenario: [TODO-003] A member who deleted every own team does not get the first team back
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test opens the page.
  Given a member deleted "My tasks" and can read no other team
  When the member opens Todo again
  Then Todo says "No teams"
  And the member can create a team
```

```gherkin
@cloud
Scenario: [TODO-004] A member who signs out leaves nothing of the own teams to the next person at the browser
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A sign-out sends the waiting changes first, and asks before it gives one up"
  # Test: todo/try/typing.ts › "Two people at one browser see and send nothing of each other"
  Given Sam is signed in to Todo in a browser that Robin uses too
  When Sam signs out, and Robin signs in to Todo in the same browser
  Then Todo showed its sign-in page after Sam signed out
  And Robin sees Robin's own teams and nothing of Sam's
```

```gherkin
@cloud
Scenario: [TODO-008] A member who signs out in one tab leaves no teams in another tab
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A sign-out in one tab takes the teams off the other tab"
  Given Sam has Todo open in two tabs of a browser that Robin uses too
  When Sam signs out in one tab
  Then the other tab shows the sign-in page too, and nothing of Sam's teams
```

```gherkin
@cloud
Scenario: [TODO-009] A member finds nothing of the person before on a page that stayed open
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A page of another person says so, and teams that did not load get a second try"
  # Coverage: partial. The test covers a browser that keeps no data of Todo.
  Given a page of Todo shows Kim's teams, and Robin signed in to Todo in another tab of the same browser
  When Robin returns to the page of Kim
  Then the page says "Another person signed in. Reload the page." and shows no team of Kim
```

```gherkin
@cloud
Scenario: [TODO-005] A member whose teams cannot load is told so and can try again
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A page of another person says so, and teams that did not load get a second try"
  # Note: An empty Todo would look as if the teams were gone.
  Given a member opens Todo for the first time in a browser while the cloud answers that it is too busy
  When the page cannot load the teams
  Then the page says that the teams could not load, and never "No teams"
  And the member can try again on the page, and sees the teams once the cloud answers
```

```gherkin
@cloud
Scenario: [TODO-007] A member who lost the app sees no team any more, also on an open page
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A person who lost the app sees nothing any more"
  # Note: Starkeep refuses the member within two minutes (ACCESS-636).
  Given Kim has "Family" open, and a cloud operator took Todo off Kim's account two minutes ago, and Kim has a connection
  When Kim changes a task, or loads Todo again
  Then the page says "You can no longer use Todo", and shows no team
  And the task stays as it was for Sam
```

## Teams

```gherkin
@cloud
Scenario: [TODO-010] A team owner creates a team that nobody else sees
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Test: todo/try/walk.ts › "A new team and its people"
  # Coverage: partial. No test opens the page of Alex or Robin.
  Given Sam has Todo open
  When Sam creates the team "Birthday"
  Then "Birthday" opens for Sam and says "No tasks"
  And Kim, Alex and Robin do not see "Birthday" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-011] A team owner renames a team for everybody who can read it
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test opens the page.
  Given Sam, Kim and Alex see "Family"
  When Sam renames the team to "Our family"
  Then Sam sees "Our family"
  And Kim and Alex see "Our family" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-012] A team owner deletes a team for everybody after a confirmation
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A deleted team is gone"
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test opens the page of another person.
  Given "Family" holds the task "Book the train"
  When Sam chooses to delete the team, and confirms that the team and its tasks go for everyone
  Then Sam no longer sees the team
  And Kim and Alex no longer see the team or "Book the train" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-013] A team owner who does not confirm the deletion keeps the team
  # Intent: confirmed
  Given Sam chose to delete "Family", and Todo asks for a confirmation
  When Sam cancels
  Then the team and all its tasks stay for Sam, Kim and Alex
```

```gherkin
@cloud
Scenario: [TODO-014] A team owner whose connection breaks during the creation of a team loses no text
  # Intent: unclear
  # Test: todo/try/typing.ts › "A team whose creation broke off takes no text with it, and a second try creates it once"
  # Note: A new team opens once the cloud has it, because a task typed earlier would have no team.
  Given Kim has "Family" open, and the connection breaks while the cloud creates Kim's team "Choir"
  When Kim adds the task "Typed meanwhile"
  Then the task stands in "Family"
  And the page says "You need a connection to create a team.", and "Choir" is still in its field
  And a second try with a connection creates "Choir" once and opens it
```

## People of a team

```gherkin
@cloud
Scenario Outline: [TODO-020] A team owner gives another person a right in a team
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A new team and its people"
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test gives "Can read" on the page.
  Given Robin uses Todo and does not see "Family"
  When Sam opens "People" of the team, adds Robin and sets <right>
  Then Sam sees Robin with <right> in the list of people
  And Robin sees "Family" with its tasks after loading Todo again, and <can or cannot> change them

  Examples:
    | right       | can or cannot |
    | "Can write" | can           |
    | "Can read"  | cannot        |
```

```gherkin
@cloud
Scenario: [TODO-033] A team owner shares a team only with the button
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A new team and its people"
  # Note: In some browsers, one key on a closed choice picks a name at once.
  Given Sam has "People" of "Family" open and uses the keyboard
  When Sam moves through the choice "Add a person" and picks nobody with "Add"
  Then the list of people stays as it was
  And Robin still does not see "Family"
```

```gherkin
@cloud
Scenario: [TODO-034] A team owner gives a task to a person who joined a moment ago
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A person who just joined gets a task, and two quick changes of a right hold up nothing"
  Given Robin does not see "Family"
  When Sam adds Robin to the team and assigns "Book the train" to Robin right after it
  Then the task shows Robin as its assignee, and the page reports no problem
```

```gherkin
@cloud
Scenario: [TODO-035] A team owner who changes a right twice in a row works on without a wait
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A person who just joined gets a task, and two quick changes of a right hold up nothing"
  Given Alex can read "Family"
  When Sam sets Alex to "Can write" and at once back to "Can read", and then adds a task
  Then the task shows its ID with the number within a few seconds
```

```gherkin
@cloud
Scenario: [TODO-036] A team owner who reloads right after sharing a team sees the new right
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A new team and its people"
  Given Sam gave Kim the right "Can write" in "Band" a second ago
  When Sam loads Todo again with a slow connection
  Then "People" shows Kim with "Can write" at once
```

```gherkin
@cloud
Scenario: [TODO-021] A team owner lets a reader write
  # Intent: confirmed
  Given Alex can read "Family"
  When Sam sets Alex to "Can write"
  And Alex loads Todo again
  Then Alex can add a task and change every task of the team
```

```gherkin
@cloud
Scenario: [TODO-022] A team owner picks from the named people who use Todo and are not in the team yet
  # Intent: confirmed
  # Note: An admin gives people their names in Starkeep Admin. Starkeep lists no person without a name (APP-DATA-633).
  Given Robin uses Todo, and so does another member, who has no name in Starkeep
  When Sam opens the choice of people to add to "Family"
  Then the choice names Robin, and neither Sam, Kim nor Alex
  And the choice offers no entry for the member without a name
```

```gherkin
@cloud
Scenario: [TODO-023] A team owner whom nobody can join yet sees no empty choice
  # Intent: confirmed
  Given no other person with a name uses Todo
  When Sam opens "People" of a team
  Then Sam sees "Owner" beside the own name, and no choice of people
```

```gherkin
@cloud
Scenario: [TODO-024] A writer sees "No name" for a person without a name, and works with the team as usual
  # Intent: confirmed
  Given Robin has no name in Starkeep, owns the team "Garden" and gave Kim "Can write"
  When Kim opens "Garden" and its list of people
  Then the owner appears as "No name"
  And Kim can assign a task to "No name", and the task shows "No name" as its assignee
  And no page shows an ID or an email address in place of the name
```

```gherkin
@cloud
Scenario Outline: [TODO-025] A team owner still decides about a person whose name is gone
  # Intent: confirmed
  Given Kim can write in "Family", and a cloud operator cleared Kim's name
  When Sam <change> the person "No name" in "People"
  Then Kim <result> after loading Todo again

  Examples:
    | change              | result                     |
    | sets "Can read" for | can read the team, no more |
    | removes             | does not see the team      |
```

```gherkin
@cloud
Scenario: [TODO-026] A reader sees who has which right, and cannot change it
  # Intent: confirmed
  Given Alex has "Family" open
  When Alex opens "People"
  Then the list names Sam as "Owner", Kim with "Can write" and Alex with "Can read"
  And the list offers no control to add or remove a person or to change a right
```

```gherkin
@cloud
Scenario: [TODO-027] A team owner removes a person, whose tasks then have no assignee
  # Intent: confirmed
  Given "Book the train" is assigned to Kim, and "Pack rain jackets" to Alex
  When Sam removes Kim from the team
  Then "Book the train" stays in the team without an assignee
  And "Pack rain jackets" stays assigned to Alex
```

```gherkin
@cloud
Scenario: [TODO-028] A writer who was removed and added again sees the team and the former assignments
  # Intent: unclear
  # Test: todo/test/work.test.ts › "A task of a person who left shows as unassigned, for everybody"
  # Coverage: partial. No test adds the person again.
  Given Sam removed Kim from the team while "Book the train" was assigned to Kim
  And "Book the train" showed no assignee meanwhile
  When Sam adds Kim again with "Can write"
  And Kim loads Todo again
  Then Kim sees the team with all its tasks and can write
  And "Book the train" is assigned to Kim again, unless somebody chose another assignee meanwhile
```

```gherkin
@cloud
Scenario: [TODO-029] A reader never sees a person without a right as an assignee
  # Intent: confirmed
  # Test: todo/test/work.test.ts › "A task of a person who left shows as unassigned, for everybody"
  Given Kim assigned "Book the train" to Kim at the moment when Sam removed Kim from the team
  When Alex loads the team
  Then "Book the train" shows no assignee
```

```gherkin
@cloud
Scenario: [TODO-030] A team owner keeps a person who lost the app in the team until removing the person
  # Intent: confirmed
  # Note: Todo loses nothing when a cloud operator gives the app back.
  Given "Book the train" is assigned to Kim, and a cloud operator took Todo off Kim's account
  When Sam opens the team
  Then Kim still stands in "People" by name, and "Book the train" is still assigned to Kim
  And Sam can remove Kim, or assign the task to another person
  And Kim finds the team as before once a cloud operator gives Todo back
```

```gherkin
@cloud
Scenario Outline: [TODO-031] A writer goes on working in a team whose owner is gone
  # Intent: unclear
  Given Sam owns "Family", and a cloud operator <event>
  When Kim loads Todo again
  Then Kim still sees the team and can add and change tasks, and Alex can still read it
  And "People" shows <name> as "Owner"
  And nobody can rename or delete the team or change its people

  Examples:
    | event                       | name      |
    | took Todo off Sam's account | Sam       |
    | deleted Sam's account       | "No name" |
```

```gherkin
@cloud
Scenario: [TODO-032] A cloud operator who deletes an account finds its private teams still stored, and nobody can open them
  # Intent: unclear
  Given only Sam could read the team "Diary", and the cloud operator deleted Sam's account
  When the cloud operator uninstalls Todo and asks for the deletion of its data
  Then the number of entries that Starkeep shows before the deletion includes those of "Diary"
  And nobody could open "Diary" in Todo in the meantime, the cloud operator included
```

## Who may do what

Sections "Comments" and "Files" hold the same rules for comments and files.

```gherkin
@cloud
Scenario Outline: [TODO-040] A team owner may change everything in the team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Kim added the task "Book the train" to "Family"
  When Sam <action>
  Then the change stays for Sam after loading Todo again
  And Kim and Alex see the result after they load Todo again

  Examples:
    | action                                                                                         |
    | adds a task                                                                                    |
    | changes the title, the notes, the status, the assignee, the project and the parent of the task |
    | deletes the task                                                                               |
    | adds, renames and deletes a project                                                            |
```

```gherkin
@cloud
Scenario Outline: [TODO-041] A writer may change every task of the team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Sam added the task "Pack rain jackets" to "Family"
  When Kim <action>
  Then the change stays for Kim after loading Todo again
  And Sam and Alex see the result after they load Todo again

  Examples:
    | action                                                                                         |
    | adds a task                                                                                    |
    | changes the title, the notes, the status, the assignee, the project and the parent of the task |
    | deletes the task                                                                               |
    | adds, renames and deletes a project                                                            |
```

```gherkin
@cloud
Scenario Outline: [TODO-042] A writer cannot change the team itself or its people
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Kim has "Family" open, and Kim's page offers no control to <action>
  When Kim sends a changed request to <action>
  Then the answer is "Only the owner can change this"
  And the team, its people and their rights stay as they were

  Examples:
    | action                      |
    | rename the team             |
    | change the code of the team |
    | change the statuses         |
    | delete the team             |
    | add Robin                   |
    | set Alex to "Can write"     |
    | remove Alex                 |
    | remove Kim                  |
```

```gherkin
@cloud
Scenario: [TODO-043] A reader sees the whole team
  # Intent: confirmed
  Given a task of "Family" has a title, notes, the status "In Progress", the assignee Kim, a comment and a file
  When Alex opens the team and the task
  Then Alex sees the title, the notes, the status, the assignee, the comment and the file
  And the page says "Read only"
```

```gherkin
@cloud
Scenario Outline: [TODO-044] A reader cannot change anything in the team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Test: todo/try/typing.ts › "The page of a person who can only read offers no change"
  Given Alex has "Family" open, and a task of the team is assigned to Alex
  And Alex's page offers no control to <action>
  When Alex sends a changed request to <action>
  Then the answer is a refusal that says that Alex cannot make this change
  And the team, its people and its tasks stay as they were

  Examples:
    | action                              |
    | check off the task assigned to Alex |
    | change the title of a task          |
    | change the notes of a task          |
    | change the assignee of a task       |
    | add a task                          |
    | add a project                       |
    | add or remove a file                |
    | relate two tasks                    |
    | delete a task                       |
    | rename the team                     |
    | delete the team                     |
    | add Robin                           |
    | set Alex to "Can write"             |
    | remove Kim                          |
```

```gherkin
@cloud
Scenario: [TODO-045] An outsider sees no trace of a team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given "Family" holds the task "Book the train"
  When Robin opens Todo
  Then neither the team, its tasks nor the rights of its people appear for Robin
  And nothing that Robin's page received names the team or the task
```

```gherkin
@cloud
Scenario Outline: [TODO-046] An outsider gets the same answer for a hidden team as for one that does not exist
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  # Note: The answer has the same status and the same text in both cases.
  Given Robin knows the ID of "Family" and of one of its tasks
  When Robin sends a changed request to <action>
  Then the answer is "Not found"
  And the same request with an ID that nobody uses gets the same answer
  And nothing changes for Sam, Kim and Alex

  Examples:
    | action                         |
    | rename the team                |
    | delete the team                |
    | give Robin a right in the team |
    | remove Kim from the team       |
    | add a task to the team         |
    | change the task                |
    | delete the task                |
```

```gherkin
@cloud
Scenario: [TODO-047] A cloud operator has no further right in Todo than any other person
  # Intent: confirmed
  # Note: The rule covers the app. A cloud operator still controls the cloud account that stores the entries.
  Given a cloud operator uses Todo, and nobody gave the operator a right in "Family"
  When the cloud operator opens Todo, or sends a changed request to delete the team
  Then the team does not appear, and the request gets "Not found"
```

```gherkin
@cloud
Scenario: [TODO-048] A writer whose right was reduced is told that the next change was not saved
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A change of a person who can only read by now is told"
  Given Kim has "Family" open, and Sam has just set Kim to "Can read"
  When Kim changes the title of "Book the train"
  Then the page says "'Book the train' was not saved. You can only read this team."
  And "Book the train" has the former title again
  And the team appears for Kim without the controls to change it
```

```gherkin
@cloud
Scenario Outline: [TODO-049] A person who was just removed from a team gets the answers of an outsider
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  # Note: Without a connection, the page shows what the browser holds until the next contact with the cloud.
  Given Kim has a task of "Family" open
  And Sam has just removed Kim
  When Kim's page asks to <action>
  Then nothing of the team arrives, and nothing changes for Sam and Alex
  And the team and the open task disappear from Kim's page
  And a request about the team gets "Not found"

  Examples:
    | action          |
    | load Todo again |
    | change the task |
    | add a task      |
    | delete the task |
```

```gherkin
@cloud
Scenario Outline: [TODO-050] A writer cannot store what the page does not offer
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check covers the number, the second entry of the team and another person outside the team alone.
  Given Kim can write in "Family" and owns the team "Garden"
  When Kim sends a changed request to <action>
  Then <result>

  Examples:
    | action                                     | result                                                    |
    | assign a task of the team to Robin         | the task shows no assignee                                |
    | move a task of the team to "Garden"        | the task stays in "Family" for Sam and Alex               |
    | set a status that the team does not have   | the task stays in the list, under the status of new tasks |
    | add a task under the ID of an existing one | the existing task stays as it was                         |
    | choose the number of a new task            | the task gets the next free number                        |
    | add a second entry with a name of the team | the team keeps its name, its code and its statuses        |
```

## Projects

```gherkin
@cloud
Scenario: [TODO-140] A writer collects tasks of a team in a project
  # Intent: confirmed
  # Test: todo/try/walk.ts › "Statuses, a code, subtasks, a parent, an assignee, a deleted comment and a deleted project"
  Given Kim has "Family" open, and "Book the train" belongs to no project
  When Kim adds the project "Trip to Boston" and chooses it in the field "Project" of "Book the train"
  Then the project stands below "Family" for Sam, Kim and Alex after they load Todo again
  And the project lists "Book the train" alone
  And "Family" still lists all tasks of the team
```

```gherkin
@cloud
Scenario: [TODO-141] A writer who adds a task in an open project finds it there
  # Intent: confirmed
  Given Kim has the project "Trip to Boston" open
  When Kim adds the task "Pack the bags"
  Then the task belongs to "Trip to Boston" and stands in its list
  And a subtask that Kim adds to "Pack the bags" belongs to "Trip to Boston" too
```

```gherkin
@cloud
Scenario: [TODO-142] A writer deletes a project and keeps its tasks
  # Intent: confirmed
  # Test: todo/try/walk.ts › "Statuses, a code, subtasks, a parent, an assignee, a deleted comment and a deleted project"
  # Test: todo/test/work.test.ts › "A task of a deleted project counts as a task without one, and the deletion changes no task"
  Given "Book the train" belongs to the project "Trip to Boston"
  When Kim deletes the project and confirms
  Then the project is gone for Sam, Kim and Alex after they load Todo again
  And "Book the train" stays in "Family" without a project
```

```gherkin
@cloud
Scenario: [TODO-143] A reader who can read a team reads all its projects
  # Intent: confirmed
  # Note: A project decides nothing about access. The team alone does.
  Given "Family" has the project "Trip to Boston"
  When Alex opens Todo
  Then Alex sees the project and its tasks, and no control to add, rename or delete a project
```

## Tasks

```gherkin
@cloud
Scenario: [TODO-060] A writer adds a task with a title alone
  # Intent: confirmed
  Given Kim has "Family" open
  When Kim adds the task "Book the train"
  Then the task appears under "Todo" without notes and without an assignee
```

```gherkin
@cloud
Scenario Outline: [TODO-061] A writer sets the status of a task
  # Intent: confirmed
  Given a task of "Family" has the status <before>
  When Kim <action>
  Then the task appears under <after>

  Examples:
    | before        | action                        | after         |
    | "Backlog"     | sets the status "In Review"   | "In Review"   |
    | "Todo"        | sets the status "In Progress" | "In Progress" |
    | "In Progress" | checks the task off           | "Done"        |
    | "Done"        | takes the check mark away     | "Todo"        |
```

```gherkin
@cloud
Scenario Outline: [TODO-062] A writer assigns a task to anybody who can read the team, or to nobody
  # Intent: confirmed
  Given Kim has a task of "Family" open
  When Kim opens the choice of assignees and picks <choice>
  Then the task shows <shown>
  And the choice did not offer Robin

  Examples:
    | choice   | shown       |
    | Sam      | Sam         |
    | Kim      | Kim         |
    | Alex     | Alex        |
    | "Nobody" | no assignee |
```

```gherkin
@cloud
Scenario: [TODO-063] A writer's text is saved without a button
  # Intent: confirmed
  Given Kim has a task of "Family" open
  When Kim types notes and moves on to another field
  Then the notes are still there after Kim loads Todo again
```

```gherkin
@cloud
Scenario Outline: [TODO-068] A writer keeps a text that nobody added or saved yet
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A refused text waits for the return to its task, and a text for a deleted project is told"
  # Test: todo/try/typing.ts › "A text that nobody added, and one from just before a reload or a sign-out, stay"
  # Note: The text stays in the open page alone. A sign-out and the end of the session give it up.
  Given Kim typed <text>
  When Kim <leaves>
  Then <result>

  Examples:
    | text                                        | leaves                                    | result                                         |
    | a comment for "Book the train" and no "Add" | opens another task and then the first one | the comment is still in its field              |
    | a comment for "Book the train" and no "Add" | reloads the page                          | the browser asks before it closes the page     |
    | a new title for "Book the train"            | reloads the page at once                  | the browser asks, and the task keeps the title |
    | a new title for "Book the train"            | signs out at once                         | the task has the new title                     |
    | notes that are too long for Todo            | opens another task and then the first one | the whole text is still in its field           |
```

```gherkin
@cloud
Scenario Outline: [TODO-064] A writer cannot leave a name or a title blank
  # Intent: confirmed
  Given Kim has Todo open
  When Kim <action> only spaces
  Then <result>

  Examples:
    | action                                      | result                                        |
    | creates a team with a name of               | no team appears                               |
    | adds a task with a title of                 | no task appears                               |
    | creates a project with a name of            | no project appears                            |
    | replaces the title of an existing task with | the task keeps its former title for everybody |
```

```gherkin
@cloud
Scenario: [TODO-065] A reader sees another person's text exactly as typed
  # Intent: confirmed
  # Note: Another person's text must never run as a part of the page.
  Given Kim gave a task the title "<b>Tickets</b>" and notes that hold a script tag
  When Alex opens the task
  Then Alex reads both texts with their signs, exactly as Kim typed them
  And nothing in the texts changes the look of the page or runs
```

```gherkin
@cloud
Scenario: [TODO-066] A reader sees another person's change when Todo loads again
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  Given Alex has "Family" open
  And Kim checked off "Book the train" a moment ago
  When Alex loads Todo again
  Then "Book the train" appears under "Done"
```

```gherkin
@cloud
Scenario: [TODO-067] A reader who comes back to the window sees what others changed meanwhile
  # Intent: unclear
  # Test: todo/try/walk.ts › "Two people see one team"
  # Coverage: partial. The test sends the event of a return and does not look at the scroll position.
  Given Alex has "Family" open and works in another window
  And Kim checked off "Book the train" meanwhile
  When Alex goes back to the window with Todo
  Then "Book the train" appears under "Done" without another step
  And the open task and the scroll position stay as Alex left them
```

```gherkin
@cloud
Scenario: [TODO-200] A writer deletes a task together with everything that belongs to it
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check opens no page.
  Given "Book the train" has notes, comments of Sam and Kim, a file and a related task
  When Kim deletes "Book the train"
  Then the task, its notes, its comments and its file are gone for Sam, Kim and Alex after they load Todo again
  And the related task stays and no longer names "Book the train"
```

## Statuses

```gherkin
@cloud
Scenario Outline: [TODO-150] A team owner changes the statuses of the team
  # Intent: confirmed
  # Test: todo/try/walk.ts › "Statuses, a code, subtasks, a parent, an assignee, a deleted comment and a deleted project"
  # Test: todo/test/work.test.ts › "A change of one status leaves the entries of the others alone"
  # Coverage: partial. The walk adds and moves a status. The unit test also renames one and marks one as finished.
  Given "Family" has the statuses "Backlog", "Blocked", "Todo", "In Progress", "In Review", "Done" and "Duplicate" of a new team
  When Sam <action>
  Then Sam, Kim and Alex see <result> after they load Todo again

  Examples:
    | action                        | result                                        |
    | adds the status "Waiting"     | "Waiting" in the choice of each task's status |
    | renames "Blocked" to "Stuck"  | the blocked tasks under "Stuck"               |
    | moves "In Review" to the top  | the tasks in review first                     |
    | marks "In Review" as finished | the tasks in review as finished               |
```

```gherkin
@cloud
Scenario: [TODO-151] A team owner cannot remove a status that a task has
  # Intent: confirmed
  # Test: todo/test/work.test.ts › "The owner cannot remove a status that a task has"
  # Coverage: partial. No test opens the page.
  Given a task of "Family" has the status "Blocked"
  When Sam opens "Statuses"
  Then "Blocked" shows the number of its tasks and no control to remove it
  And Sam can remove it once no task has it
```

```gherkin
@cloud
Scenario: [TODO-152] A writer keeps a task in the list whose status somebody removed at the same moment
  # Intent: confirmed
  # Test: todo/test/work.test.ts › "A task with a status that the owner removed meanwhile keeps its name and stays finished"
  Given Kim finished a task with the status "Shipped" while Sam removed "Shipped"
  When Kim loads Todo again
  Then the task stands under "Shipped" and still counts as finished
  And the choice of a status offers "Shipped" to no other task
```

```gherkin
@cloud
Scenario: [TODO-153] A team owner who changes the statuses on two devices keeps both changes
  # Intent: unclear
  # Test: todo/try/walk.ts › "Changes of the statuses from two devices of the owner"
  Given Sam added the status "Waiting" on a phone without a connection, and set "Pack the camera" to it there
  And Sam then renamed "Blocked" to "Stuck" on a computer
  When the connection of the phone returns
  Then both devices show "Waiting" and "Stuck"
  And "Pack the camera" stands under "Waiting"
```

```gherkin
@cloud
Scenario Outline: [TODO-154] A team owner who moves statuses on two devices sees one order on both
  # Intent: unclear
  # Test: todo/try/walk.ts › "Changes of the statuses from two devices of the owner"
  # Coverage: partial. The walk covers both rows in one run.
  # Note: A move places one status between its two neighbors, and changes no other status.
  Given "Family" has the statuses "Backlog", "Blocked", "Todo", "In Progress", "In Review", "Done" and "Duplicate" in this order
  And a phone of Sam has no connection
  When Sam <first> on a computer, then <second> on the phone, and the connection of the phone returns
  Then both devices show the order <order>

  Examples:
    | first                                | second                              | order                                                  |
    | moves "Backlog" below "Blocked"      | moves "In Review" above "In Progress" | Blocked, Backlog, Todo, In Review, In Progress, Done, Duplicate |
    | moves "In Review" to the top         | moves "In Review" above "In Progress" | Backlog, Blocked, Todo, In Review, In Progress, Done, Duplicate |
```

```gherkin
@cloud
Scenario Outline: [TODO-155] A team owner keeps a status for new tasks after changes on two devices
  # Intent: unclear
  # Test: todo/test/work.test.ts › "The status of new tasks stays, and is not finished, when another device removed or finished it"
  # Coverage: partial. The unit test sets the entries that two devices leave, and no test opens the page.
  # Note: One device alone offers neither change for the status of new tasks.
  Given new tasks of "Family" start in "Todo", and no task has the status "Backlog"
  And a phone of Sam has no connection
  When Sam lets new tasks start in "Backlog" on the phone, and <change> on a computer
  And the connection of the phone returns
  Then both devices show "Backlog" as a status that is not finished
  And a new task stands under "Backlog"

  Examples:
    | change                        |
    | removes "Backlog"             |
    | marks "Backlog" as finished   |
```

```gherkin
@cloud
Scenario: [TODO-156] A team owner who took away both finished statuses on two devices can finish one again
  # Intent: unclear
  # Test: todo/test/work.test.ts › "The owner can finish a status again after two devices took away both finished ones"
  # Coverage: partial. No test opens the page.
  # Note: One device alone keeps the last finished status.
  Given "Done" and "Duplicate" count as finished in "Family"
  And Sam unmarked "Done" on a phone without a connection, and "Duplicate" on a computer
  When the connection of the phone returns
  Then no task of "Family" can be checked off
  And "Statuses" still lets Sam mark a status as finished
```

```gherkin
@cloud
Scenario: [TODO-157] A writer marks a task as a duplicate of another one
  # Intent: unclear
  # Test: todo/try/walk.ts › "A duplicate counts as finished, and a click on the circle still gives Done"
  # Coverage: partial. The walk relates no task here. TODO-163 covers the relation.
  # Note: A team that exists already gets no new status. Its owner can add one.
  Given a new team has the tasks "Book the train" and "Buy train tickets"
  When the writer sets "Buy train tickets" to "Duplicate" and relates it to "Book the train"
  Then "Buy train tickets" stands under "Duplicate" and counts as finished
  And each of the two tasks names the other one under "Related tasks"
  And a task that somebody checks off still gets the status "Done"
```

## Subtasks and related tasks

```gherkin
@cloud
Scenario: [TODO-160] A writer divides a task into subtasks
  # Intent: confirmed
  # Test: todo/try/walk.ts › "Statuses, a code, subtasks, a parent, an assignee, a deleted comment and a deleted project"
  # Coverage: partial. No test clicks from a parent to a subtask.
  Given Kim has the task "Pack the bags" open
  When Kim adds the subtasks "Pack the camera" and "Pack rain jackets", and checks off the second
  Then the list shows "1/2 subtasks" beside "Pack the bags" and "Part of Pack the bags" below each subtask
  And a click in the open task leads from the parent to a subtask and back
```

```gherkin
@cloud
Scenario: [TODO-161] A writer cannot make a task a part of itself
  # Intent: confirmed
  # Test: todo/test/work.test.ts › "Two tasks that became a part of each other both show, and one change ends the circle"
  # Coverage: partial. No test looks at the choice of parents.
  Given "Pack the camera" is a subtask of "Pack the bags"
  When Kim looks for a parent of "Pack the bags"
  Then the choice offers neither "Pack the bags" nor "Pack the camera"
```

```gherkin
@cloud
Scenario: [TODO-162] A writer who deletes a task keeps its subtasks
  # Intent: confirmed
  # Test: todo/test/work.test.ts › "A deletion of a task changes no other entry, and its parts stay"
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  Given "Pack the camera" is a subtask of "Pack the bags"
  When Kim deletes "Pack the bags"
  Then "Pack the camera" stays in the list as a task without a parent
```

```gherkin
@cloud
Scenario Outline: [TODO-163] A writer relates two tasks
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  Given Kim can write in "Family" and owns the team "Garden"
  When Kim relates "Book the train" to <other>
  Then each of the two tasks names the other one under "Related tasks" for Kim
  And Alex sees <seen>

  Examples:
    | other                          | seen                           |
    | "Reserve a hotel" of "Family"  | the same                       |
    | "Water the plants" of "Garden" | no trace of "Water the plants" |
```

## IDs of tasks

```gherkin
@cloud
Scenario: [TODO-170] A writer reads a short ID at each task
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Test: todo/try/walk.ts › "A new team and its people"
  Given "Family" has the code "FAM", and its last task got the ID "FAM-12"
  When Kim adds a task with a connection
  Then the task shows "FAM-13" within a few seconds, and Sam and Alex see the same ID
  And no other task of the team ever gets "FAM-13", also after Kim deleted the task
```

```gherkin
@cloud
Scenario: [TODO-171] A team owner changes the code of the team
  # Intent: confirmed
  # Test: todo/try/walk.ts › "Statuses, a code, subtasks, a parent, an assignee, a deleted comment and a deleted project"
  Given the tasks of "Family" have IDs such as "FAM-1"
  When Sam sets "Task IDs start with" to "HOME"
  Then the same task shows "HOME-1" for Sam, Kim and Alex after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-172] A member finds a task by its ID
  # Intent: confirmed
  Given "Book the train" has the ID "FAM-1"
  When a member who can read the team searches for "fam-1"
  Then the result shows "Book the train" first
```

## Files

```gherkin
@cloud
Scenario Outline: [TODO-180] A writer attaches a file to a task
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A file comes, opens and goes"
  # Coverage: partial. The walk opens a Markdown file, and the check of the rights stores an image.
  Given Kim has the task "Pack the bags" open, and has a connection
  When Kim adds <file>
  Then the file stands under "Files" for Sam, Kim and Alex after they load Todo again
  And <shown>

  Examples:
    | file                       | shown                                                |
    | the image "wall.png"       | the task shows a small picture, which opens in large |
    | the file "packing-list.md" | a click shows the text with its headings and lists   |
```

```gherkin
@cloud
Scenario: [TODO-185] A member whose file did not load is told so and opens it again
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A file whose link did not arrive says so, and opens at the next try"
  Given a task of "Family" has a file, and the cloud fails to hand it out for a moment
  When Kim opens the file
  Then the page says "The file did not load."
  And Kim sees the file after opening it again later
```

```gherkin
@cloud
Scenario: [TODO-184] A writer goes on working while a file uploads
  # Intent: confirmed
  # Test: todo/try/typing.ts › "An upload holds up no other change, and a text for a deleted task is told"
  Given Kim adds a large file to a task over a slow connection
  When Kim adds the task "Book hotel" before the file arrived
  Then Sam sees "Book hotel" after loading Todo again, while the file still uploads
```

```gherkin
@cloud
Scenario: [TODO-186] A writer adds a file to a new task and goes on typing
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A file arrives beside other changes, and a file that did not arrive stays told"
  # Coverage: partial. No test opens the page of Sam or Alex.
  Given Kim has just added the task "Collect the papers", and the cloud does not have it yet
  When Kim adds a file to the task and writes several comments meanwhile
  Then the file stands under "Files" for Sam, Kim and Alex after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-187] A writer whose file did not arrive reads so until closing the line
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A file arrives beside other changes, and a file that did not arrive stays told"
  Given the connection broke while Kim added a file, and the page says "You need a connection to add a file."
  When Kim changes something else
  Then the line stays until Kim closes it or adds a file again
```

```gherkin
@cloud
Scenario Outline: [TODO-181] A writer cannot attach a file that Todo does not take
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test picks such a file on the page.
  Given Kim has a task open
  When Kim adds <file>
  Then the page says <answer>, and no file appears

  Examples:
    | file              | answer                           |
    | a PDF document    | "Only images and Markdown files" |
    | an image of 30 MB | "A file can have up to 25 MB"    |
```

```gherkin
@cloud
Scenario: [TODO-182] A writer removes a file, also one of another person
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Test: todo/try/walk.ts › "A file comes, opens and goes"
  Given Sam attached "plan.png" to a task of "Family"
  When Kim removes the file
  Then the file is gone for Sam, Kim and Alex after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-183] An outsider opens no file of a team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  # Note: A link that a person opened before the right ended works for up to five more minutes.
  Given Kim attached "wall.png" to a task of "Family"
  When Robin sends a changed request for the file, or Kim does after Sam removed Kim from the team
  Then the answer is "Not found"
```

## Two people and one task

```gherkin
@cloud
Scenario: [TODO-070] A writer keeps the own change when another person changes another field of the same task
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  Given Sam and Kim have the same task open
  When Kim changes its notes while Sam sets its status to "In Progress"
  And Kim loads Todo again
  Then Kim sees the new notes and "In Progress"
```

```gherkin
@cloud
Scenario: [TODO-071] A writer sees one whole text after two people changed the same field
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  # Coverage: partial. The test changes the status twice and no title.
  # Note: The change that arrives last wins. Todo shows no conflict.
  Given Sam and Kim have the same task open
  When Sam saves the title "Book the train" and Kim saves "Book two seats" right after it
  And both load Todo again
  Then both see "Book two seats"
```

```gherkin
@cloud
Scenario: [TODO-072] A writer goes on typing while another person's change of the same field arrives
  # Intent: confirmed
  Given Kim types notes for a task, and the notes are not saved yet
  When Todo loads notes that Sam saved for the same task
  Then the text that Kim types stays in the field, and the cursor stays in place
```

```gherkin
@cloud
Scenario: [TODO-077] A writer who goes on typing while a slow cloud saves the text loses nothing
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A slow answer changes no typed text, and a second try after a lost answer adds nothing twice"
  Given Kim uses a browser that refuses to keep data of Todo, and the cloud needs a second for each change
  When Kim types notes, leaves the field, comes back at once and types on
  Then the field shows all that Kim typed at every moment, and so does the task after Kim loads Todo again
```

```gherkin
@cloud
Scenario: [TODO-078] A writer who adds two tasks over a broken connection gets both texts back
  # Intent: confirmed
  # Test: todo/try/typing.ts › "Two texts that Todo could not save both come back"
  # Test: todo/test/unsaved.test.ts › "Every text that came back stands in the field, one after the other"
  Given Kim uses a browser that refuses to keep data of Todo, and the connection is about to break
  When Kim adds the tasks "Came back first" and "Came back second" in a row, and the cloud gets neither
  Then the field shows "Came back first", and shows "Came back second" once Kim has added the first one again
```

```gherkin
@cloud
Scenario: [TODO-073] A writer whose task somebody deleted is told that the change was not kept
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  # Test: todo/test/work.test.ts › "The page says once for each task what the cloud did not keep, and the line goes when the person closes it"
  # Note: After a reload of the page, the line says "Something" in place of the title.
  Given Kim has the task "Book hotel" open, and Sam has just deleted it
  When Kim changes the notes of the task or comments on it
  Then the page says "'Book hotel' was deleted. Your change was not kept."
  And the task does not come back for anybody
  And the line goes when Kim closes it, and does not come back
```

```gherkin
@cloud
Scenario: [TODO-075] A writer whose task somebody deleted is told about a comment that nobody added
  # Intent: confirmed
  # Test: todo/try/typing.ts › "An upload holds up no other change, and a text for a deleted task is told"
  Given Kim typed a comment for "Book hotel" and did not add it, and Sam deleted the task
  When Kim returns to the window
  Then the page says "'Book hotel' was deleted. Your text was not kept."
```

```gherkin
@cloud
Scenario: [TODO-076] A writer whose project somebody deleted is told about a task that nobody added
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A refused text waits for the return to its task, and a text for a deleted project is told"
  Given Kim typed a new task in the project "Museums" and did not add it, and Sam deleted the project
  When Kim returns to the window
  Then the page says "'Museums' was deleted. Your text was not kept."
```

```gherkin
@cloud
Scenario: [TODO-074] A writer who deletes a task that somebody deleted a moment earlier sees no error
  # Intent: confirmed
  Given Sam and Kim have the same task open, and Sam has just deleted it
  When Kim deletes the task
  Then the task disappears from Kim's page without an error
```

## Without a connection

```gherkin
@cloud
Scenario Outline: [TODO-190] A member works with the tasks without a connection
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  # Coverage: partial. No test assigns a task without a connection.
  Given a member has opened Todo in this browser before, and now has no connection
  When the member opens Todo and <action>
  Then the page shows the result at once
  And the result is still there after a reload without a connection
  And everybody in the team sees the result once the member has a connection again

  Examples:
    | action                                         |
    | adds a task with notes                         |
    | changes the title, the status and the assignee |
    | comments on a task                             |
    | adds a project                                 |
    | relates two tasks                              |
    | deletes a task                                 |
```

```gherkin
@cloud
Scenario: [TODO-191] A member without a connection still finds tasks
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  Given a member has no connection, and the note of "Book hotel" holds the word "breakfast"
  When the member searches for "breakfast"
  Then the result shows "Book hotel"
```

```gherkin
@cloud
Scenario Outline: [TODO-192] A member without a connection reads what needs one
  # Intent: confirmed
  # Test: todo/try/walk.ts › "What needs a connection says so"
  # Coverage: partial. No test deletes or shares a team without a connection.
  Given a member has Todo open without a connection
  When the member <action>
  Then the page says <answer>
  And <state>

  Examples:
    | action         | answer                                    | state                                   |
    | creates a team | "You need a connection to create a team." | the name of the team stays in the field |
    | deletes a team | "You need a connection to delete a team." | the team stays                          |
    | adds a person  | "You need a connection to share a team."  | the list of people stays as it was      |
    | adds a file    | "You need a connection to add a file."    | no file appears                         |
    | opens a file   | "You need a connection to open files."    | the names of the files stay             |
    | signs out      | "You need a connection to sign out."      | the member stays signed in              |
```

```gherkin
@cloud
Scenario: [TODO-193] A member sees how many changes wait for a connection
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  Given a member has no connection
  When the member makes three changes and waits a few seconds
  Then the page says "3 changes waiting."
  And the line goes soon after the connection returns
```

```gherkin
@cloud
Scenario: [TODO-194] A member reads the end of a long ID until a new task has its number
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  # Test: todo/test/work.test.ts › "A task shows the end of its ID until Starkeep numbered it"
  Given a member has no connection
  When the member adds the task "Book hotel"
  Then the task shows six characters in place of an ID such as "FAM-12"
  And the task shows its ID with the number soon after the connection returns
```

```gherkin
@cloud
Scenario Outline: [TODO-195] A writer who lost the right while offline is told what was not saved
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A change of a person who can only read by now is told"
  # Test: todo/try/walk.ts › "The changes of both arrive, also in one task, and a change of a deleted task is told"
  # Test: todo/try/walk.ts › "A lost team leaves the browser with its waiting changes"
  Given Kim changed "Book hotel" without a connection, and Sam meanwhile <event>
  When Kim's connection returns
  Then <result>

  Examples:
    | event                     | result                                                                    |
    | set Kim to "Can read"     | the page says "'Book hotel' was not saved. You can only read this team."  |
    | deleted the task          | the page says "'Book hotel' was deleted. Your change was not kept."       |
    | removed Kim from the team | the team and Kim's change leave the page, without a line about the change |
```

```gherkin
@cloud
Scenario: [TODO-196] A member who signs out sends the waiting changes first
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A sign-out sends the waiting changes first, and asks before it gives one up"
  Given a member has a change that waits, and the connection has just returned
  When the member signs out
  Then Todo shows its sign-in page, and the change is there for the other people of the team
```

```gherkin
@cloud
Scenario: [TODO-197] A member who signs out is asked before a change gets lost
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A sign-out sends the waiting changes first, and asks before it gives one up"
  Given the cloud did not take a change of a member, because somebody had deleted the task
  When the member signs out
  Then the page says "1 change is not saved." and offers "Sign out anyway" and "Cancel"
  And "Cancel" keeps the member signed in
  And "Sign out anyway" shows the sign-in page, and the change is gone
```

```gherkin
@cloud
Scenario: [TODO-198] A member whose browser keeps nothing works with a connection
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A browser that keeps no copy works with a connection, and an outage of the sign-in service ends no session"
  Given a member uses a browser that refuses to keep data of Todo
  When the member opens Todo with a connection
  Then the member reads and changes everything as in other browsers
  And no line speaks of waiting changes
```

```gherkin
@cloud
Scenario: [TODO-199] A member stays signed in while the sign-in service does not answer
  # Intent: confirmed
  # Test: todo/try/walk.ts › "A browser that keeps no copy works with a connection, and an outage of the sign-in service ends no session"
  # Coverage: partial. No test covers a browser that keeps the tasks.
  Given a member has Todo open, and the sign-in service of the cloud does not answer for a while
  When the member changes a task
  Then Todo does not show its sign-in page, and the teams stay on the page
  And a browser that keeps nothing says "Not saved. Starkeep did not answer.", and any other browser keeps the change and sends it later
```

## Session and long texts

```gherkin
@cloud
Scenario: [TODO-081] A writer whose connection broke after the save gets one task, not two
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A slow answer changes no typed text, and a second try after a lost answer adds nothing twice"
  # Coverage: partial. The test covers a browser that keeps no data of Todo, and reads the page of Kim alone.
  Given Kim added the task "Book the train", and the connection broke before the answer arrived
  When the connection returns, and Kim adds the text again where it came back into the field
  Then "Book the train" appears once for Kim, Sam and Alex
```

```gherkin
@cloud
Scenario: [TODO-084] A writer whose session ended signs in again and finds the waiting changes sent
  # Intent: confirmed
  # Test: todo/try/walk.ts › "An ended session leads to the sign-in, and the waiting change arrives after it"
  # Note: A session ends after thirty days, or when a cloud operator signs the member out of all devices.
  Given Kim changed a task without a connection, and Kim's session ended meanwhile
  When the connection returns
  Then Todo shows its sign-in page, and no task of Kim
  And after Kim signs in, the change is there for Kim, Sam and Alex
```

```gherkin
@cloud
Scenario: [TODO-085] A member never sends the changes of the person who used the browser before
  # Intent: confirmed
  # Test: todo/try/typing.ts › "Two people at one browser see and send nothing of each other"
  Given Kim has changes in the browser that wait for a connection, and Kim's session ended
  When Sam signs in to Todo in the same browser
  Then Sam sees nothing of Kim's changes
  And nothing that Kim changed is saved under Sam's name
  And Kim's changes are sent once Kim signs in there again
```

```gherkin
@cloud
Scenario Outline: [TODO-087] A writer who types more text than Todo can store is told so and keeps the text
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A text that is too long comes back into its field"
  # Coverage: partial. The test covers the title of a new task alone.
  # Note: One entry of Starkeep holds at most 16 KiB, counted over all its fields (APP-DATA-745).
  Given Kim pastes a text of 20 KiB as <field>
  When Kim saves the text
  Then the page says "Not saved. The text or the file is too large"
  And the whole text stays in the field, so that Kim can shorten it
  And <stored> for everybody

  Examples:
    | field                         | stored                |
    | the notes of an existing task | the former notes stay |
    | the title of a new task       | no task appears       |
    | the name of a new team        | no team appears       |
```

## Comments

```gherkin
@cloud
Scenario Outline: [TODO-100] A person who can write comments on a task, and everybody in the team reads the comment
  # Intent: confirmed
  # Test: todo/try/walk.ts › "The daily work and a reload without a connection"
  # Coverage: partial. No test looks at the order and the time.
  Given a task of "Family" has a comment from yesterday
  When <person> adds the comment "Window seats, please"
  Then the comment appears below the older one, with the name of <person> and the time
  And Sam, Kim and Alex see it after they load Todo again

  Examples:
    | person |
    | Sam    |
    | Kim    |
```

```gherkin
@cloud
Scenario Outline: [TODO-101] The author of a comment and the team owner delete it
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Kim wrote a comment on a task of "Family"
  When <person> deletes the comment
  Then the comment is gone for Sam, Kim and Alex after they load Todo again

  Examples:
    | person |
    | Kim    |
    | Sam    |
```

```gherkin
@cloud
Scenario: [TODO-102] A writer cannot delete another person's comment
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Sam wrote a comment, and Kim's page offers no control to delete it
  When Kim sends a changed request to delete the comment
  Then the answer says that only the author or the owner of the team can delete it
  And the comment stays
```

```gherkin
@cloud
Scenario: [TODO-103] A reader reads the comments and cannot delete those of others
  # Intent: confirmed
  Given Kim wrote a comment on a task of "Family"
  When Alex opens the task
  Then Alex reads the comment with Kim's name and the time, and sees no control to delete it
  And a changed request of Alex to delete the comment gets a refusal, and the comment stays
```

```gherkin
@cloud
Scenario: [TODO-104] A reader cannot comment on a task
  # Intent: unclear
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. No test opens the page of Alex.
  Given Alex can read "Family", and a task of the team is assigned to Alex
  When Alex opens the task
  Then the page offers Alex no field for a comment
  And a changed request of Alex to add a comment gets "You can only read this team", and no comment appears
```

```gherkin
@cloud
Scenario: [TODO-105] A person who can no longer write cannot delete an own comment
  # Intent: unclear
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Kim wrote a comment, and Sam then set Kim to "Can read"
  When Kim opens the task
  Then Kim reads the own comment and sees no control to delete it
  And a changed request of Kim to delete the comment gets "You can only read this team", and the comment stays
  And Sam can still delete it
```

```gherkin
@cloud
Scenario Outline: [TODO-106] An outsider gets the same answer for a hidden comment as for one that does not exist
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given <outsider> knows the IDs of a task of "Family" and of a comment on it
  When <outsider> sends a changed request to <action>
  Then the answer is "Not found", as for an ID that nobody uses
  And the comments stay as they were for the people of the team

  Examples:
    | outsider                                     | action                   |
    | Robin                                        | add a comment            |
    | Robin                                        | delete the comment       |
    | Kim, whom Sam has just removed from the team | add a comment            |
    | Kim, whom Sam has just removed from the team | delete Kim's own comment |
```

```gherkin
@cloud
Scenario: [TODO-107] An outsider receives no comment of a hidden team
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given a task of "Family" has a comment by Kim
  When Robin opens Todo
  Then nothing that Robin's page received holds the comment
```

```gherkin
@cloud
Scenario Outline: [TODO-108] A reader still reads the comments of a person who left
  # Intent: confirmed
  Given Kim wrote a comment on a task of "Family"
  And <event>
  When Alex opens the task
  Then Alex reads the comment with the author <name>

  Examples:
    | event                                        | name      |
    | Sam removed Kim from the team                | Kim       |
    | a cloud operator took Todo off Kim's account | Kim       |
    | a cloud operator deleted Kim's account       | "No name" |
```

```gherkin
@cloud
Scenario: [TODO-109] A writer cannot comment in another person's name
  # Intent: confirmed
  # Test: todo/try/check.ts › "Everybody does what their right allows, and nothing more"
  # Coverage: partial. The check sends the page's own calls and opens no page.
  Given Kim can write in "Family"
  When Kim sends a changed request that names Sam as the author of a comment
  Then the comment appears with Kim's name for everybody
```

```gherkin
@cloud
Scenario: [TODO-110] A writer keeps a comment that is too long
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A text that is too long comes back into its field"
  Given Kim typed a comment of 20 KiB
  When Kim adds the comment
  Then the page says "Not saved. The text or the file is too large", and the text stays on the page
  And no comment appears for Sam and Alex
```

```gherkin
@cloud
Scenario: [TODO-111] A writer whose connection broke after the save gets one comment, not two
  # Intent: confirmed
  Given Kim added a comment, and the connection broke before the answer arrived
  When the connection returns, and Kim adds the text again where it came back into the field
  Then the comment appears once for Kim, Sam and Alex
```

## Search

```gherkin
@cloud
Scenario Outline: [TODO-120] A member finds a task by a word in any of its texts
  # Intent: confirmed
  Given only <place> of the task "Book the train" holds the word "window"
  When a member who can read the team searches for "WINDOW"
  Then the result shows the task and the name of its team
  And <passage>

  Examples:
    | place                   | passage                                          |
    | the title               | the title shows the word                         |
    | the notes               | the passage of the notes with the word appears   |
    | one comment             | the passage of the comment with the word appears |
    | the name of a file      | the name of the file appears                     |
    | the name of its project | the task appears                                 |
```

```gherkin
@cloud
Scenario: [TODO-121] A member finds only tasks that hold every word of the search
  # Intent: confirmed
  Given the task "Book the train" has the note "window seat", and the task "Clean" has the note "window"
  When a member searches for "train window"
  Then the result shows "Book the train" and not "Clean"
```

```gherkin
@cloud
Scenario: [TODO-122] A member sees matches in a title first and finished tasks last
  # Intent: confirmed
  Given the word "train" stands in the title of an open task, in the notes of an open task and in the title of a finished task
  When a member searches for "train"
  Then the results appear in this order
```

```gherkin
@cloud
Scenario: [TODO-123] A member whose search matches nothing is told so
  # Intent: confirmed
  Given no task that the member can read holds the word "zebra"
  When the member searches for "zebra"
  Then Todo says "No tasks found"
  And the member sees the team again after clearing the search
```

```gherkin
@cloud
Scenario Outline: [TODO-124] A person without a right finds nothing of a team
  # Intent: confirmed
  Given "Family" holds the task "Book the train" with a comment
  When <person> loads Todo and searches for a word of the task or of the comment
  Then Todo says "No tasks found"

  Examples:
    | person                                       |
    | Robin                                        |
    | Kim, whom Sam has just removed from the team |
```

```gherkin
@cloud
Scenario: [TODO-125] A member opens a task from the results and changes it there
  # Intent: confirmed
  Given a search of Kim shows "Book the train"
  When Kim opens the task from the results and sets it to "Done"
  Then the change is saved, and the results stay on the page
```

## Keyboard and screen reader

```gherkin
@cloud
Scenario Outline: [TODO-130] A member reaches every action with the keyboard alone
  # Intent: confirmed
  # Test: todo/try/typing.ts › "The focus keeps its place, and a search says how many tasks it found"
  # Coverage: partial. The test opens, closes, checks off, deletes and adds a task, and asks for the deletion of a team.
  Given a member uses Todo without a mouse and owns a team
  When the member wants to <action>
  Then the member reaches the control with the keyboard, sees which control has the focus, and completes the action

  Examples:
    | action                                               |
    | create, open, rename and delete a team               |
    | add a person, change the right and remove the person |
    | add, open, check off and delete a task               |
    | change title, notes, status and assignee             |
    | close the task and go on in the list                 |
```

```gherkin
@cloud
Scenario Outline: [TODO-131] A member with a keyboard never loses the place on the page
  # Intent: confirmed
  # Test: todo/try/typing.ts › "The focus keeps its place, and a search says how many tasks it found"
  Given a member uses Todo without a mouse and has the list of tasks open
  When the member <action>
  Then the focus is on <place>

  Examples:
    | action           | place                                                        |
    | opens a task     | the opened task                                              |
    | closes the task  | the same task in the list                                    |
    | deletes the task | the next task, or the field for a new task when none is left |
    | adds a task      | the field for a new task, empty                              |
```

```gherkin
@cloud
Scenario: [TODO-132] A member with a screen reader hears what each control does and its state
  # Intent: confirmed
  Given a member with a screen reader has a team with a finished task open
  When the member moves through the page
  Then the member hears each task's title, whether it is done, and its assignee
  And each field, choice and button says its name, and a name that appears several times says for whom or what it stands
  And the list of teams says which team is open
```

```gherkin
@cloud
Scenario Outline: [TODO-133] A member with a screen reader hears what happened without searching for it
  # Intent: confirmed
  # Test: todo/try/typing.ts › "The focus keeps its place, and a search says how many tasks it found"
  # Coverage: partial. The walk in todo/try/walk.ts hears the lost team. No test covers the other two events.
  Given a member with a screen reader works in Todo
  When <event>
  Then the member hears it, and the focus stays where the member works

  Examples:
    | event                                           |
    | a text could not be saved                       |
    | the session ended                               |
    | the open team disappeared because a right ended |
```

```gherkin
@cloud
Scenario: [TODO-134] A member with a keyboard or a screen reader comments and searches
  # Intent: confirmed
  # Test: todo/try/typing.ts › "The focus keeps its place, and a search says how many tasks it found"
  # Coverage: partial. No test opens a result.
  Given a member uses Todo without a mouse and with a screen reader
  When the member adds a comment, deletes it, searches for a task and opens a result
  Then the member completes each step with the keyboard
  And the member hears the author and the time of each comment, and the number of results
```

```gherkin
@cloud
Scenario: [TODO-135] A member who uses a mouse never finds the focus on a button that nobody chose
  # Intent: confirmed
  # Test: todo/try/typing.ts › "A click moves the focus to no other button"
  # Coverage: partial. The test takes the focus off the field by a command, as Safari does at a click on a button.
  # Note: The focus stood on "Sign out", and the next press of the space bar signed the member out.
  Given a member types in "New task" in Safari
  When the member clicks on another project
  Then no button has the focus
```
