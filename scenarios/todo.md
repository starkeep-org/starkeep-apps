# Todo: projects, people, tasks, comments and search

This file specifies Todo, an app in which people work on tasks together. A list of tasks is a "project", and each task belongs to exactly one project. The person who creates a project owns it and decides who else can read it and who can also write. Todo runs in the cloud alone and needs a connection. A computer or a phone opens it in the browser.

The scenario conventions live in [README.md](README.md).

Four people appear in every section, each always in the same role:

- **Sam** is the project owner. Sam created the project "Trip to Boston".
- **Kim** is a writer. Sam gave Kim "Can write" in "Trip to Boston".
- **Alex** is a reader. Sam gave Alex "Can read" in "Trip to Boston".
- **Robin** is an outsider. Robin uses Todo and has no right in "Trip to Boston".

A "changed request" is one that the person's page does not offer, such as one from a page that the person modified, or from a page that was open before a right ended.

Related files:

- starkeep-core [users-and-access.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/users-and-access.md): signing in to cloud apps and staying signed in (ACCESS-034, ACCESS-042, ACCESS-043), who may use an app (ACCESS-264, ACCESS-636), and a deleted account (ACCESS-643)
- starkeep-core [app-data.md](https://github.com/starkeep-org/starkeep-core/blob/main/scenarios/app-data.md): the entries that all users of an app keep together (APP-DATA-624 to APP-DATA-633), and the size of one entry (APP-DATA-745)

## Opening Todo

```gherkin
@cloud
Scenario: [TODO-001] A member who opens Todo for the first time can add a task at once
  # Intent: confirmed
  # Note: The first project belongs to the member, like every project that the member creates.
  Given a member may use Todo and has never opened it
  When the member signs in to Todo
  Then Todo shows one project of the member's own, "My tasks", which says "No tasks"
  And the member can add a task to the project without another step
```

```gherkin
@cloud
Scenario: [TODO-002] A member who opens Todo for the first time in two windows at once gets one first project
  # Intent: confirmed
  Given a member may use Todo and has never opened it
  When the member opens Todo in two windows at the same moment
  Then each window shows one project "My tasks"
  And a task that the member adds in one window appears in the other window after it loads again
```

```gherkin
@cloud
Scenario: [TODO-003] A member who deleted every own project does not get the first project back
  # Intent: confirmed
  Given a member deleted "My tasks" and can read no other project
  When the member opens Todo again
  Then Todo says "No projects"
  And the member can create a project
```

```gherkin
@cloud
Scenario: [TODO-004] A member who signs out leaves nothing of the own projects to the next person at the browser
  # Intent: confirmed
  Given Sam is signed in to Todo in a browser that Robin uses too
  When Sam signs out, and Robin signs in to Todo in the same browser
  Then Todo showed its sign-in page after Sam signed out
  And Robin sees Robin's own projects and nothing of Sam's
```

```gherkin
@cloud
Scenario: [TODO-005] A member whose projects cannot load is told so and can try again
  # Intent: confirmed
  # Note: An empty Todo would look as if the projects were gone.
  Given a member opens Todo while the cloud answers that it is too busy
  When the page cannot load the projects
  Then the page says that the projects could not load, and never "No projects"
  And the member can try again on the page, and sees the projects once the cloud answers
```

```gherkin
@cloud
Scenario: [TODO-006] A member still works with the tasks while the names of the people cannot load
  # Intent: confirmed
  Given the cloud answers the request for entries and refuses the request for names
  When a member opens Todo
  Then the projects and their tasks appear, and the member can change a task
  And the page says that the names could not load, and does not call anybody "No name"
```

```gherkin
@cloud
Scenario: [TODO-007] A member who lost the app sees no project any more, also on an open page
  # Intent: confirmed
  # Note: Starkeep refuses the member within two minutes (ACCESS-636).
  Given Kim has "Trip to Boston" open, and a cloud operator took Todo off Kim's account two minutes ago
  When Kim changes a task, or loads Todo again
  Then the page says that this account cannot use Todo, and shows no project
  And the task stays as it was for Sam
```

## Projects

```gherkin
@cloud
Scenario: [TODO-010] A project owner creates a project that nobody else sees
  # Intent: confirmed
  Given Sam has Todo open
  When Sam creates the project "Birthday"
  Then "Birthday" opens for Sam and says "No tasks"
  And Kim, Alex and Robin do not see "Birthday" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-011] A project owner renames a project for everybody who can read it
  # Intent: confirmed
  Given Sam, Kim and Alex see "Trip to Boston"
  When Sam renames the project to "Boston in May"
  Then Sam sees "Boston in May"
  And Kim and Alex see "Boston in May" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-012] A project owner deletes a project for everybody after a confirmation
  # Intent: confirmed
  Given "Trip to Boston" holds the task "Book the train"
  When Sam chooses to delete the project, and confirms that the project and its tasks go for everyone
  Then Sam no longer sees the project
  And Kim and Alex no longer see the project or "Book the train" after they load Todo again
```

```gherkin
@cloud
Scenario: [TODO-013] A project owner who does not confirm the deletion keeps the project
  # Intent: confirmed
  Given Sam chose to delete "Trip to Boston", and Todo asks for a confirmation
  When Sam cancels
  Then the project and all its tasks stay for Sam, Kim and Alex
```

```gherkin
@cloud
Scenario: [TODO-014] A project owner never sees a part of a deleted project again, although the deletion stopped halfway
  # Intent: confirmed
  # Note: Several entries cannot change in one step. The tasks that remain have to be out of reach at once.
  Given "Trip to Boston" holds hundreds of tasks
  And the server of Todo reached its time limit after it had deleted some of them
  When Sam opens Todo again
  Then neither the project nor any of its tasks appears for Sam
  And Kim and Alex see neither the project nor any of its tasks
  And a changed request of Kim for one of the remaining tasks gets "Not found"
```

## People of a project

```gherkin
@cloud
Scenario Outline: [TODO-020] A project owner gives another person a right in a project
  # Intent: confirmed
  Given Robin uses Todo and does not see "Trip to Boston"
  When Sam opens "People" of the project, adds Robin and sets <right>
  Then Sam sees Robin with <right> in the list of people
  And Robin sees "Trip to Boston" with its tasks after loading Todo again, and <can or cannot> change them

  Examples:
    | right       | can or cannot |
    | "Can write" | can           |
    | "Can read"  | cannot        |
```

```gherkin
@cloud
Scenario: [TODO-021] A project owner lets a reader write
  # Intent: confirmed
  Given Alex can read "Trip to Boston"
  When Sam sets Alex to "Can write"
  And Alex loads Todo again
  Then Alex can add a task and change every task of the project
```

```gherkin
@cloud
Scenario: [TODO-022] A project owner picks from the named people who use Todo and are not in the project yet
  # Intent: confirmed
  # Note: An admin gives people their names in Starkeep Admin. Starkeep lists no person without a name (APP-DATA-633).
  Given Robin uses Todo, and so does another member, who has no name in Starkeep
  When Sam opens the choice of people to add to "Trip to Boston"
  Then the choice names Robin, and neither Sam, Kim nor Alex
  And the choice offers no entry for the member without a name
  And Sam reads there that an admin gives a missing person a name
```

```gherkin
@cloud
Scenario: [TODO-023] A project owner whom nobody can join yet reads why
  # Intent: confirmed
  Given no other person with a name uses Todo
  When Sam opens "People" of a project
  Then Sam sees "Owner" beside the own name, and no empty choice of people
  And Sam reads there that an admin gives a missing person a name
```

```gherkin
@cloud
Scenario: [TODO-024] A writer sees "No name" for a person without a name, and works with the project as usual
  # Intent: confirmed
  Given Robin has no name in Starkeep, owns the project "Garden" and gave Kim "Can write"
  When Kim opens "Garden" and its list of people
  Then the owner appears as "No name"
  And Kim can assign a task to "No name", and the task shows "No name" as its assignee
  And no page shows an ID or an email address in place of the name
```

```gherkin
@cloud
Scenario Outline: [TODO-025] A project owner still decides about a person whose name is gone
  # Intent: confirmed
  Given Kim can write in "Trip to Boston", and a cloud operator cleared Kim's name
  When Sam <change> the person "No name" in "People"
  Then Kim <result> after loading Todo again

  Examples:
    | change               | result                           |
    | sets "Can read" for  | can read the project, no more    |
    | removes              | does not see the project         |
```

```gherkin
@cloud
Scenario: [TODO-026] A reader sees who has which right, and cannot change it
  # Intent: confirmed
  Given Alex has "Trip to Boston" open
  When Alex opens "People"
  Then the list names Sam as "Owner", Kim with "Can write" and Alex with "Can read"
  And the list offers no control to add or remove a person or to change a right
```

```gherkin
@cloud
Scenario: [TODO-027] A project owner removes a person, whose tasks then have no assignee
  # Intent: confirmed
  Given "Book the train" is assigned to Kim, and "Pack rain jackets" to Alex
  When Sam removes Kim from the project
  Then "Book the train" stays in the project without an assignee
  And "Pack rain jackets" stays assigned to Alex
```

```gherkin
@cloud
Scenario: [TODO-028] A writer who was removed and added again sees the project, without the former assignments
  # Intent: confirmed
  Given Sam removed Kim from the project while "Book the train" was assigned to Kim
  When Sam adds Kim again with "Can write"
  And Kim loads Todo again
  Then Kim sees the project with all its tasks and can write
  And "Book the train" has no assignee
```

```gherkin
@cloud
Scenario: [TODO-029] A reader never sees a person without a right as an assignee
  # Intent: confirmed
  Given Kim assigned "Book the train" to Kim at the moment when Sam removed Kim from the project
  When Alex loads the project
  Then "Book the train" shows no assignee
```

```gherkin
@cloud
Scenario: [TODO-030] A project owner keeps a person who lost the app in the project until removing the person
  # Intent: confirmed
  # Note: Todo loses nothing when a cloud operator gives the app back.
  Given "Book the train" is assigned to Kim, and a cloud operator took Todo off Kim's account
  When Sam opens the project
  Then Kim still stands in "People" by name, and "Book the train" is still assigned to Kim
  And Sam can remove Kim, or assign the task to another person
  And Kim finds the project as before once a cloud operator gives Todo back
```

```gherkin
@cloud
Scenario Outline: [TODO-031] A writer goes on working in a project whose owner is gone
  # Intent: unclear
  Given Sam owns "Trip to Boston", and a cloud operator <event>
  When Kim loads Todo again
  Then Kim still sees the project and can add and change tasks, and Alex can still read it
  And "People" shows <name> as "Owner"
  And nobody can rename or delete the project or change its people

  Examples:
    | event                         | name      |
    | took Todo off Sam's account   | Sam       |
    | deleted Sam's account         | "No name" |
```

```gherkin
@cloud
Scenario: [TODO-032] A cloud operator who deletes an account finds its private projects still stored, and nobody can open them
  # Intent: unclear
  Given only Sam could read the project "Diary", and the cloud operator deleted Sam's account
  When the cloud operator uninstalls Todo and asks for the deletion of its data
  Then the number of entries that Starkeep shows before the deletion includes those of "Diary"
  And nobody could open "Diary" in Todo in the meantime, the cloud operator included
```

## Who may do what

Section "Comments" holds the same rules for comments.

```gherkin
@cloud
Scenario Outline: [TODO-040] A project owner may change everything in the project
  # Intent: confirmed
  Given Kim added the task "Book the train" to "Trip to Boston"
  When Sam <action>
  Then the change stays for Sam after loading Todo again
  And Kim and Alex see the result after they load Todo again

  Examples:
    | action                                                               |
    | adds a task                                                          |
    | changes the title, the notes, the status and the assignee of the task |
    | deletes the task                                                     |
```

```gherkin
@cloud
Scenario Outline: [TODO-041] A writer may change every task of the project
  # Intent: confirmed
  Given Sam added the task "Pack rain jackets" to "Trip to Boston"
  When Kim <action>
  Then the change stays for Kim after loading Todo again
  And Sam and Alex see the result after they load Todo again

  Examples:
    | action                                                                |
    | adds a task                                                           |
    | changes the title, the notes, the status and the assignee of the task |
    | deletes the task                                                      |
```

```gherkin
@cloud
Scenario Outline: [TODO-042] A writer cannot change the project itself or its people
  # Intent: confirmed
  Given Kim has "Trip to Boston" open, and Kim's page offers no control to <action>
  When Kim sends a changed request to <action>
  Then the answer is "Only the owner can change this"
  And the project, its people and their rights stay as they were

  Examples:
    | action                          |
    | rename the project              |
    | delete the project              |
    | add Robin                       |
    | set Alex to "Can write"         |
    | remove Alex                     |
    | remove Kim                      |
```

```gherkin
@cloud
Scenario: [TODO-043] A reader sees the whole project
  # Intent: confirmed
  Given a task of "Trip to Boston" has a title, notes, the status "In progress" and the assignee Kim
  When Alex opens the project and the task
  Then Alex sees the title, the notes, the status and the assignee
  And the project says that Alex can only read it
```

```gherkin
@cloud
Scenario Outline: [TODO-044] A reader cannot change anything in the project
  # Intent: confirmed
  Given Alex has "Trip to Boston" open, and a task of the project is assigned to Alex
  And Alex's page offers no control to <action>
  When Alex sends a changed request to <action>
  Then the answer is a refusal that says that Alex cannot make this change
  And the project, its people and its tasks stay as they were

  Examples:
    | action                                     |
    | check off the task assigned to Alex        |
    | change the title of a task                 |
    | change the notes of a task                 |
    | change the assignee of a task              |
    | add a task                                 |
    | delete a task                              |
    | rename the project                         |
    | delete the project                         |
    | add Robin                                  |
    | set Alex to "Can write"                    |
    | remove Kim                                 |
```

```gherkin
@cloud
Scenario: [TODO-045] An outsider sees no trace of a project
  # Intent: confirmed
  Given "Trip to Boston" holds the task "Book the train"
  When Robin opens Todo
  Then neither the project, its tasks nor the rights of its people appear for Robin
  And nothing that Robin's page received names the project or the task
```

```gherkin
@cloud
Scenario Outline: [TODO-046] An outsider gets the same answer for a hidden project as for one that does not exist
  # Intent: confirmed
  # Note: The answer has the same status and the same text in both cases.
  Given Robin knows the ID of "Trip to Boston" and of one of its tasks
  When Robin sends a changed request to <action>
  Then the answer is "Not found"
  And the same request with an ID that nobody uses gets the same answer
  And nothing changes for Sam, Kim and Alex

  Examples:
    | action                             |
    | rename the project                 |
    | delete the project                 |
    | give Robin a right in the project  |
    | remove Kim from the project        |
    | add a task to the project          |
    | change the task                    |
    | delete the task                    |
```

```gherkin
@cloud
Scenario: [TODO-047] A cloud operator has no further right in Todo than any other person
  # Intent: confirmed
  # Note: The rule covers the app. A cloud operator still controls the cloud account that stores the entries.
  Given a cloud operator uses Todo, and nobody gave the operator a right in "Trip to Boston"
  When the cloud operator opens Todo, or sends a changed request to delete the project
  Then the project does not appear, and the request gets "Not found"
```

```gherkin
@cloud
Scenario: [TODO-048] A writer whose right was reduced cannot save the next change
  # Intent: confirmed
  Given Kim has "Trip to Boston" open and types notes for a task
  And Sam has just set Kim to "Can read"
  When Kim's page sends the notes
  Then the page says that the notes are not saved, because Kim can only read this project
  And Kim can still copy the typed text
  And the project appears for Kim without the controls to change it
```

```gherkin
@cloud
Scenario Outline: [TODO-049] A person who was just removed from a project gets the answers of an outsider
  # Intent: confirmed
  # Note: The page may show what it loaded earlier until its next request.
  Given Kim has a task of "Trip to Boston" open
  And Sam has just removed Kim
  When Kim's page asks to <action>
  Then nothing of the project arrives, and nothing changes for Sam and Alex
  And the project and the open task disappear from Kim's page
  And a request about the project gets "Not found"

  Examples:
    | action              |
    | load Todo again     |
    | change the task     |
    | add a task          |
    | delete the task     |
```

```gherkin
@cloud
Scenario Outline: [TODO-050] A writer cannot store what the page does not offer
  # Intent: confirmed
  Given Kim can write in "Trip to Boston" and owns the project "Garden"
  When Kim sends a changed request to <action>
  Then <result>

  Examples:
    | action                                     | result                                                      |
    | assign a task of the project to Robin      | the answer is a refusal, and the assignee stays as it was   |
    | move a task of the project to "Garden"     | the task stays in "Trip to Boston" for Sam and Alex         |
    | set a status that Todo does not have       | the answer is a refusal, and the status stays as it was     |
    | add a task under the ID of an existing one | the existing task stays as it was                           |
```

```gherkin
@cloud
Scenario Outline: [TODO-051] A project owner cannot give a right to somebody who cannot hold one
  # Intent: confirmed
  Given Sam owns "Trip to Boston"
  When Sam sends a changed request to give a right to <person>
  Then the answer says that this person cannot be added
  And the list of people stays as it was

  Examples:
    | person                       |
    | an ID that belongs to nobody |
    | a person who cannot use Todo |
    | Sam                          |
```

## Tasks

```gherkin
@cloud
Scenario: [TODO-060] A writer adds a task with a title alone
  # Intent: confirmed
  Given Kim has "Trip to Boston" open
  When Kim adds the task "Book the train"
  Then the task appears under "To do" without notes and without an assignee
```

```gherkin
@cloud
Scenario Outline: [TODO-061] A writer sets the status of a task
  # Intent: confirmed
  Given a task of "Trip to Boston" has the status <before>
  When Kim <action>
  Then the task appears under <after>

  Examples:
    | before        | action                         | after         |
    | "To do"       | sets the status "In progress"  | "In progress" |
    | "In progress" | checks the task off            | "Done"        |
    | "Done"        | takes the check mark away      | "To do"       |
```

```gherkin
@cloud
Scenario Outline: [TODO-062] A writer assigns a task to anybody who can read the project, or to nobody
  # Intent: confirmed
  Given Kim has a task of "Trip to Boston" open
  When Kim opens the choice of assignees and picks <choice>
  Then the task shows <shown>
  And the choice did not offer Robin

  Examples:
    | choice   | shown            |
    | Sam      | Sam              |
    | Kim      | Kim              |
    | Alex     | Alex             |
    | "Nobody" | no assignee      |
```

```gherkin
@cloud
Scenario: [TODO-063] A writer's text is saved without a button
  # Intent: confirmed
  Given Kim has a task of "Trip to Boston" open
  When Kim types notes and moves on to another field
  Then the notes are still there after Kim loads Todo again
```

```gherkin
@cloud
Scenario Outline: [TODO-064] A writer cannot leave a name or a title blank
  # Intent: confirmed
  Given Kim has Todo open
  When Kim <action> only spaces
  Then <result>

  Examples:
    | action                                        | result                                        |
    | creates a project with a name of              | no project appears                            |
    | adds a task with a title of                   | no task appears                               |
    | replaces the title of an existing task with   | the task keeps its former title for everybody |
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
  Given Alex has "Trip to Boston" open
  And Kim checked off "Book the train" a moment ago
  When Alex loads Todo again
  Then "Book the train" appears under "Done"
```

```gherkin
@cloud
Scenario: [TODO-067] A reader who comes back to the window sees what others changed meanwhile
  # Intent: unclear
  Given Alex has "Trip to Boston" open and works in another window
  And Kim checked off "Book the train" meanwhile
  When Alex goes back to the window with Todo
  Then "Book the train" appears under "Done" without another step
  And the open task and the scroll position stay as Alex left them
```

## Two people and one task

```gherkin
@cloud
Scenario: [TODO-070] A writer keeps the own change when another person changes another field of the same task
  # Intent: confirmed
  Given Sam and Kim have the same task open
  When Kim changes its notes while Sam sets its status to "In progress"
  And Kim loads Todo again
  Then Kim sees the new notes and "In progress"
```

```gherkin
@cloud
Scenario: [TODO-071] A writer sees one whole text after two people changed the same field
  # Intent: confirmed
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
Scenario: [TODO-073] A writer who types in a task that somebody deleted does not lose the text silently
  # Intent: confirmed
  Given Kim types notes for a task, and Sam has just deleted the task
  When Kim's page sends the notes
  Then the page says that the notes are not saved, because the task no longer exists
  And Kim can still copy the typed text
  And the task does not come back for anybody
```

```gherkin
@cloud
Scenario: [TODO-074] A writer who deletes a task that somebody deleted a moment earlier sees no error
  # Intent: confirmed
  Given Sam and Kim have the same task open, and Sam has just deleted it
  When Kim deletes the task
  Then the task disappears from Kim's page without an error
```

## Connection, session and long texts

```gherkin
@cloud
Scenario Outline: [TODO-080] A writer whose text could not be saved keeps it and saves it later
  # Intent: confirmed
  Given Kim types <text>, and <problem>
  When Kim saves the text
  Then the page says that the text is not saved, and the text stays on the page
  And Kim can save it from there once the problem is over, without typing it again

  Examples:
    | text                    | problem                                    |
    | the notes of a task     | the computer lost its connection           |
    | a new title of a task   | the computer lost its connection           |
    | the title of a new task | the computer lost its connection           |
    | the name of a project   | the computer lost its connection           |
    | the notes of a task     | the cloud answers that it is too busy      |
```

```gherkin
@cloud
Scenario: [TODO-081] A writer whose connection broke after the save gets one task, not two
  # Intent: confirmed
  Given Kim added the task "Book the train", and the connection broke before the answer arrived
  And the page says that the task is not saved
  When Kim adds the task again from the text on the page
  Then "Book the train" appears once for Kim, Sam and Alex
```

```gherkin
@cloud
Scenario Outline: [TODO-082] A writer sees the stored value again after a choice could not be saved
  # Intent: confirmed
  Given a task is "To do" and has no assignee, and Kim's computer lost its connection
  When Kim <action>
  Then the page says that the change is not saved
  And the task shows <value>

  Examples:
    | action                | value       |
    | checks the task off   | "To do"     |
    | assigns it to Alex    | no assignee |
```

```gherkin
@cloud
Scenario: [TODO-083] A member keeps seeing the loaded tasks while the connection is gone
  # Intent: confirmed
  Given a member has a project open, and the computer lost its connection
  When Todo tries to load the projects again
  Then the projects and tasks stay on the page as loaded before
  And the member learns that the page may show an old state
```

```gherkin
@cloud
Scenario: [TODO-084] A writer whose session ended while typing signs in again and still has the text
  # Intent: confirmed
  # Note: A session ends after thirty days, or when a cloud operator signs the member out of all devices.
  Given Kim types notes for a task, and Kim's session ended meanwhile
  When Kim's page sends the notes
  Then the page says that Kim has to sign in again, and offers the way to do so
  And after signing in, Kim finds the typed text and can save it
```

```gherkin
@cloud
Scenario: [TODO-085] A member never saves the text of the person who used the browser before
  # Intent: confirmed
  Given Kim typed notes that are not saved, and Kim's session ended
  When Sam signs in to Todo in the same browser
  Then no page of the browser saves Kim's text under Sam's name
  And Sam does not see Kim's text
```

```gherkin
@cloud
Scenario: [TODO-086] A writer who closes the page with unsaved text is asked first
  # Intent: confirmed
  Given the page says that Kim's notes are not saved
  When Kim closes the page
  Then the browser asks whether Kim wants to leave
  And Kim can stay and still has the text
```

```gherkin
@cloud
Scenario Outline: [TODO-087] A writer who types more text than Todo can store is told so and keeps the text
  # Intent: confirmed
  # Note: One entry of Starkeep holds at most 16 KiB, counted over all its fields (APP-DATA-745).
  Given Kim pastes a text of 20 KiB as <field>
  When Kim saves the text
  Then the page says that the text is not saved because it is too long
  And the whole text stays in the field, so that Kim can shorten it
  And <stored> for everybody

  Examples:
    | field                         | stored                       |
    | the notes of an existing task | the former notes stay        |
    | the title of a new task       | no task appears              |
    | the name of a new project     | no project appears           |
```

```gherkin
@cloud
Scenario: [TODO-088] A writer can still assign and check off a task with the longest notes that Todo accepts
  # Intent: confirmed
  Given Kim saved the longest notes that Todo accepts for a task without an assignee
  When Kim assigns the task to Alex and sets the status "In progress"
  Then both changes are saved, and the notes stay whole
```

## Comments

```gherkin
@cloud
Scenario Outline: [TODO-100] A person who can write comments on a task, and everybody in the project reads the comment
  # Intent: confirmed
  Given a task of "Trip to Boston" has a comment from yesterday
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
Scenario Outline: [TODO-101] The author of a comment and the project owner delete it
  # Intent: confirmed
  Given Kim wrote a comment on a task of "Trip to Boston"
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
  Given Sam wrote a comment, and Kim's page offers no control to delete it
  When Kim sends a changed request to delete the comment
  Then the answer says that only the author or the owner of the project can delete it
  And the comment stays
```

```gherkin
@cloud
Scenario: [TODO-103] A reader reads the comments and cannot delete those of others
  # Intent: confirmed
  Given Kim wrote a comment on a task of "Trip to Boston"
  When Alex opens the task
  Then Alex reads the comment with Kim's name and the time, and sees no control to delete it
  And a changed request of Alex to delete the comment gets a refusal, and the comment stays
```

```gherkin
@cloud
Scenario: [TODO-104] A reader cannot comment on a task
  # Intent: unclear
  Given Alex can read "Trip to Boston", and a task of the project is assigned to Alex
  When Alex opens the task
  Then the page offers Alex no field for a comment
  And a changed request of Alex to add a comment gets "You can only read this project", and no comment appears
```

```gherkin
@cloud
Scenario: [TODO-105] A person who can no longer write cannot delete an own comment
  # Intent: unclear
  Given Kim wrote a comment, and Sam then set Kim to "Can read"
  When Kim opens the task
  Then Kim reads the own comment and sees no control to delete it
  And a changed request of Kim to delete the comment gets "You can only read this project", and the comment stays
  And Sam can still delete it
```

```gherkin
@cloud
Scenario Outline: [TODO-106] An outsider gets the same answer for a hidden comment as for one that does not exist
  # Intent: confirmed
  Given <outsider> knows the IDs of a task of "Trip to Boston" and of a comment on it
  When <outsider> sends a changed request to <action>
  Then the answer is "Not found", as for an ID that nobody uses
  And the comments stay as they were for the people of the project

  Examples:
    | outsider                                             | action                  |
    | Robin                                                | add a comment           |
    | Robin                                                | delete the comment      |
    | Kim, whom Sam has just removed from the project      | add a comment           |
    | Kim, whom Sam has just removed from the project      | delete Kim's own comment |
```

```gherkin
@cloud
Scenario: [TODO-107] An outsider receives no comment of a hidden project
  # Intent: confirmed
  Given a task of "Trip to Boston" has a comment by Kim
  When Robin opens Todo
  Then nothing that Robin's page received holds the comment
```

```gherkin
@cloud
Scenario Outline: [TODO-108] A reader still reads the comments of a person who left
  # Intent: confirmed
  Given Kim wrote a comment on a task of "Trip to Boston"
  And <event>
  When Alex opens the task
  Then Alex reads the comment with the author <name>

  Examples:
    | event                                          | name      |
    | Sam removed Kim from the project               | Kim       |
    | a cloud operator took Todo off Kim's account   | Kim       |
    | a cloud operator deleted Kim's account         | "No name" |
```

```gherkin
@cloud
Scenario: [TODO-109] A writer cannot comment in another person's name
  # Intent: confirmed
  Given Kim can write in "Trip to Boston"
  When Kim sends a changed request that names Sam as the author of a comment
  Then the comment appears with Kim's name for everybody
```

```gherkin
@cloud
Scenario Outline: [TODO-110] A writer keeps a comment that could not be saved
  # Intent: confirmed
  Given Kim typed a comment, and <problem>
  When Kim adds the comment
  Then the page says that the comment is not saved and why, and the text stays on the page
  And no comment appears for Sam and Alex

  Examples:
    | problem                                      |
    | the comment has 20 KiB                       |
    | the computer lost its connection             |
    | the session ended                            |
    | Sam has just deleted the task                |
```

```gherkin
@cloud
Scenario: [TODO-111] A writer whose connection broke after the save gets one comment, not two
  # Intent: confirmed
  Given Kim added a comment, and the connection broke before the answer arrived
  When Kim adds the comment again from the text on the page
  Then the comment appears once for Kim, Sam and Alex
```

```gherkin
@cloud
Scenario: [TODO-112] A reader sees no comment of a deleted task, although the deletion stopped halfway
  # Intent: confirmed
  Given a task has many comments, and Kim deleted the task
  And the server of Todo reached its time limit after it had deleted some of the comments
  When Alex loads Todo again
  Then Alex sees neither the task nor any of its comments, also in a search
```

## Search

```gherkin
@cloud
Scenario Outline: [TODO-120] A member finds a task by a word in any of its texts
  # Intent: confirmed
  Given only <place> of the task "Book the train" holds the word "window"
  When a member who can read the project searches for "WINDOW"
  Then the result shows the task and the name of its project
  And <passage>

  Examples:
    | place             | passage                                        |
    | the title         | the title shows the word                       |
    | the notes         | the passage of the notes with the word appears |
    | one comment       | the passage of the comment with the word appears |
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
  And the member sees the project again after clearing the search
```

```gherkin
@cloud
Scenario Outline: [TODO-124] A person without a right finds nothing of a project
  # Intent: confirmed
  Given "Trip to Boston" holds the task "Book the train" with a comment
  When <person> loads Todo and searches for a word of the task or of the comment
  Then Todo says "No tasks found"

  Examples:
    | person                                          |
    | Robin                                           |
    | Kim, whom Sam has just removed from the project |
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
  Given a member uses Todo without a mouse and owns a project
  When the member wants to <action>
  Then the member reaches the control with the keyboard, sees which control has the focus, and completes the action

  Examples:
    | action                                         |
    | create, open, rename and delete a project      |
    | add a person, change the right and remove the person |
    | add, open, check off and delete a task         |
    | change title, notes, status and assignee       |
    | close the task and go on in the list           |
```

```gherkin
@cloud
Scenario Outline: [TODO-131] A member with a keyboard never loses the place on the page
  # Intent: confirmed
  Given a member uses Todo without a mouse and has the list of tasks open
  When the member <action>
  Then the focus is on <place>

  Examples:
    | action                                   | place                                                        |
    | opens a task                             | the opened task                                              |
    | closes the task                          | the same task in the list                                    |
    | deletes the task                         | the next task, or the field for a new task when none is left |
    | adds a task                              | the field for a new task, empty                              |
```

```gherkin
@cloud
Scenario: [TODO-132] A member with a screen reader hears what each control does and its state
  # Intent: confirmed
  Given a member with a screen reader has a project with a finished task open
  When the member moves through the page
  Then the member hears each task's title, whether it is done, and its assignee
  And each field, choice and button says its name, and a name that appears several times says for whom or what it stands
  And the list of projects says which project is open
```

```gherkin
@cloud
Scenario Outline: [TODO-133] A member with a screen reader hears what happened without searching for it
  # Intent: confirmed
  Given a member with a screen reader works in Todo
  When <event>
  Then the member hears it, and the focus stays where the member works

  Examples:
    | event                                             |
    | a text could not be saved                         |
    | the session ended                                 |
    | the open project disappeared because a right ended |
```

```gherkin
@cloud
Scenario: [TODO-134] A member with a keyboard or a screen reader comments and searches
  # Intent: confirmed
  Given a member uses Todo without a mouse and with a screen reader
  When the member adds a comment, deletes it, searches for a task and opens a result
  Then the member completes each step with the keyboard
  And the member hears the author and the time of each comment, and the number of results
```
