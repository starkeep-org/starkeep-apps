import { newGroupId } from "@starkeep/app-client/browser";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, Refused, showPerson, signInUrl, signOut } from "./api";
import { Files } from "./Files";
import { headOf, search, wordsOf } from "./search";
import {
  codeFrom,
  DEFAULT_STATUSES,
  labelOf,
  MAX_STATUSES,
  OTHER_PERSON,
  relationOf,
  statusOf,
  type Everything,
  type Found,
  type Project,
  type Team,
  type Statuses,
  type Task,
  type TaskChange,
  type Texts,
} from "./shared";
import { partsBelow, toSettle, withSameCode } from "./work";

/** Sends a change. `now` shows it on the page before the cloud answers. */
type Write = (work: () => Promise<unknown>, now?: (all: Everything) => Everything) => Promise<boolean>;

interface Problem {
  text: string;
  signedOut: boolean;
}
const problemOf = (e: unknown, before = ""): Problem => ({
  text: before + (e instanceof Refused ? e.message : "Starkeep did not answer."),
  signedOut: e instanceof Refused && e.status === 401,
});

/** Whether the server answered the question for the first team. A deleted one does not come back. */
let askedForFirst = false;

/** Reads all teams, and has the server create and number what is missing. */
async function loadEverything(): Promise<Everything> {
  const all = await api.all();
  const missing = toSettle(all);
  if (!missing || (askedForFirst && !missing.unfinished && Object.keys(missing.tasks).length === 0)) return all;
  // Without an answer, the page shows what it has, and the next load asks again.
  const settled = await api.settle(missing).catch(() => null);
  if (!settled) return all;
  askedForFirst = true;
  if (settled.changed) return api.all();
  const numberOf = (task: Task) => task.number ?? settled.numbers[task.team_id]?.[task.id] ?? null;
  return { ...all, tasks: all.tasks.map((task) => ({ ...task, number: numberOf(task) })) };
}

function useEverything() {
  const [all, setAll] = useState<Everything | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const latest = useRef(0);
  /** The last answer of the server, without the changes that are on their way. */
  const stored = useRef<Everything | null>(null);
  const writing = useRef(0);
  const lastWrite = useRef<Promise<unknown>>(Promise.resolve());

  const load = useCallback(async () => {
    const mine = ++latest.current;
    let next: Everything;
    try {
      next = await loadEverything();
    } catch (e) {
      // A person who lost the app must not keep reading the teams here.
      if (e instanceof Refused && e.status === 403) {
        stored.current = null;
        setAll(null);
      }
      throw e;
    }
    if (mine !== latest.current) return;
    // The page stays, so a text that this person typed is not lost.
    if (stored.current && stored.current.me !== next.me) throw new Refused(409, OTHER_PERSON);
    showPerson(next.me);
    stored.current = next;
    setAll(next);
  }, []);

  const write = useCallback<Write>(
    async (work, now) => {
      let saved = true;
      writing.current++;
      // A load that is on its way does not know this change.
      latest.current++;
      if (now) setAll((shown) => shown && now(shown));
      try {
        // One after the other, so a change of a new task never arrives before the task.
        const mine = lastWrite.current.then(work);
        lastWrite.current = mine.catch(() => {});
        await mine;
        setProblem(null);
      } catch (e) {
        saved = false;
        setProblem(problemOf(e, "Not saved. "));
        setAll(stored.current);
      }
      // The last of several changes loads for all of them.
      if (--writing.current === 0) await load().catch(() => {});
      return saved;
    },
    [load],
  );

  // No notice tells the page about another person's change, so a return to the
  // window loads. A return can send both events, and one load answers them.
  useEffect(() => {
    let running = false;
    const open = async (first: boolean) => {
      if (running || writing.current > 0 || document.visibilityState !== "visible") return;
      running = true;
      try {
        await load();
        setProblem((shownNow) => (first || shownNow?.signedOut ? null : shownNow));
      } catch (e) {
        if (first && e instanceof Refused && e.status === 401) location.assign(signInUrl);
        else if (first || e instanceof Refused) setProblem(problemOf(e));
      } finally {
        running = false;
      }
    };
    const back = () => void open(stored.current === null);
    back();
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [load]);

  return { all, problem, clearProblem: () => setProblem(null), write };
}

const changeTask = (write: Write, task: Task, { notes, ...change }: TaskChange) =>
  write(
    () => api.changeTask(task, { ...change, ...(notes === undefined ? {} : { notes }) }),
    (shown) => ({ ...shown, tasks: shown.tasks.map((t) => (t.id === task.id ? { ...t, ...change } : t)) }),
  );

/** The list on the page: the tasks of a team, or those of one of its projects. */
interface Place {
  team: string;
  project: string | null;
}
/** The place that this person opened last in this browser. */
const lastPlaceKey = (me: string) => `todo:place:${me}`;
const lastPlace = (me: string): Partial<Place> => JSON.parse(localStorage.getItem(lastPlaceKey(me)) ?? "{}") as Partial<Place>;

/** The notes and the comments' texts of the open task. They load again with each new answer of the server. */
function useTexts(all: Everything, { id, team_id }: Task) {
  const [texts, setTexts] = useState<Texts | null>(null);
  const [failed, setFailed] = useState(false);
  const comments = all.comments.filter((comment) => comment.task_id === id).map((comment) => comment.id).join(" ");
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    const next = await api.textsOf({ id, team_id }).catch(() => null);
    // Notes that were saved in the meantime are newer than this answer.
    if (mine !== latest.current) return;
    setFailed(next === null);
    // A comment of this page that has not reached the server keeps its text.
    if (next) setTexts((shown) => ({ notes: next.notes, comments: { ...shown?.comments, ...next.comments } }));
  }, [id, team_id]);
  useEffect(() => void load(), [load, comments]);
  useEffect(() => {
    const back = () => void load();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [load]);
  const change = (next: (shown: Texts) => Texts) => {
    latest.current++;
    setTexts((shown) => shown && next(shown));
  };
  return { texts, changeTexts: change, failed, load };
}

/** The status that a click on a task's circle gives: "Done", and not another finished status such as "Canceled". */
function toggled(team: Team, task: Task): string {
  const { list, start } = team.statuses;
  if (statusOf(team.statuses, task.status).done) return start;
  const finished = list.filter((status) => status.done);
  return (finished.find((status) => status.id === "done") ?? finished[0])?.id ?? start;
}

const addTask = (write: Write, team: Team, title: string, place: Pick<Task, "project_id" | "parent_id">) => {
  const task = { id: crypto.randomUUID(), title, ...place };
  return write(
    () => api.addTask(team.id, task),
    (shown) => ({
      ...shown,
      tasks: [
        ...shown.tasks,
        {
          ...task,
          number: null,
          team_id: team.id,
          status: team.statuses.start,
          assignee: null,
          created_at: new Date().toISOString(),
        },
      ],
    }),
  );
};

export function App() {
  const { all, problem, clearProblem, write } = useEverything();
  const [place, setPlace] = useState<Place | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** On a narrow window, the list of teams and the team take turns. */
  const [listShown, setListShown] = useState(false);
  if (!all) {
    return problem ? (
      <p className="error" role="alert">{problem.text}</p>
    ) : (
      <p className="loading dim" role="status">Loading</p>
    );
  }

  const wanted = place ?? lastPlace(all.me);
  const team = all.teams.find((p) => p.id === wanted.team) ?? all.teams[0] ?? null;
  const project = all.projects.find((p) => p.id === wanted.project && p.team_id === team?.id) ?? null;
  const task = all.tasks.find((t) => t.id === taskId) ?? null;
  const taskTeam = task && all.teams.find((p) => p.id === task.team_id);
  const show = (team: string, project: string | null = null) => {
    localStorage.setItem(lastPlaceKey(all.me), JSON.stringify({ team, project }));
    setPlace({ team, project });
    setTaskId(null);
    setQuery("");
    setListShown(false);
  };
  const searching = query.trim() !== "";

  return (
    <div className={`app${task ? " with-detail" : ""}${listShown ? " list-shown" : ""}`}>
      <Sidebar
        all={all}
        current={searching || !team ? null : { team: team.id, project: project?.id ?? null }}
        query={query}
        onQuery={(text) => {
          setQuery(text);
          setListShown(false);
        }}
        onShow={show}
        onAdd={async (name) => {
          const id = newGroupId();
          const saving = write(
            () => api.addTeam({ id, name }),
            (shown) => ({
              ...shown,
              teams: [...shown.teams, { id, name, code: codeFrom(name), owner: shown.me, access: "owner", members: [], statuses: DEFAULT_STATUSES, unfinished: false }],
            }),
          );
          show(id);
          return saving;
        }}
        onAddProject={async (team_id, name) => {
          const project = { id: crypto.randomUUID(), team_id, name };
          const saving = write(
            () => api.addProject(project),
            (shown) => ({ ...shown, projects: [...shown.projects, project] }),
          );
          show(team_id, project.id);
          return saving;
        }}
      />
      <main>
        <button className="to-list" onClick={() => setListShown(true)}>
          Teams
        </button>
        {searching ? (
          <Results all={all} query={query} openId={taskId} onOpen={setTaskId} />
        ) : team ? (
          <TeamView
            key={`${team.id} ${project?.id}`}
            all={all}
            team={team}
            project={project}
            openId={taskId}
            onOpen={setTaskId}
            write={write}
          />
        ) : (
          <p className="dim">No teams</p>
        )}
      </main>
      {task && taskTeam && (
        <Detail
          key={task.id}
          all={all}
          task={task}
          team={taskTeam}
          write={write}
          onOpen={setTaskId}
          onClose={() => setTaskId(null)}
        />
      )}
      {problem && (
        <div className="problem" role="alert">
          <span>{problem.text}</span>
          {problem.signedOut && (
            <a href={signInUrl} target="_blank" rel="noreferrer">
              Sign in in a new tab
            </a>
          )}
          <button className="plain" onClick={clearProblem}>
            Close
          </button>
        </div>
      )}
    </div>
  );
}

function Sidebar(props: {
  all: Everything;
  current: Place | null;
  query: string;
  onQuery: (query: string) => void;
  onShow: (team: string, project?: string) => void;
  onAdd: (name: string) => Promise<boolean>;
  onAddProject: (team: string, name: string) => Promise<boolean>;
}) {
  const { all, current } = props;
  return (
    <nav aria-label="Teams">
      <input
        type="search"
        aria-label="Search"
        placeholder="Search"
        value={props.query}
        onChange={(e) => props.onQuery(e.target.value)}
      />
      <ul>
        {all.teams.map((team) => (
          <li key={team.id}>
            <button
              className="team"
              aria-current={team.id === current?.team && current.project === null}
              onClick={() => props.onShow(team.id)}
            >
              <bdi>{team.name}</bdi>
              {team.access !== "owner" && <bdi className="dim">{all.names[team.owner]}</bdi>}
            </button>
            <ul className="projects" aria-label={`Projects of ${team.name}`}>
              {all.projects
                .filter((project) => project.team_id === team.id)
                .map((project) => (
                  <li key={project.id}>
                    <button
                      className="team"
                      aria-current={team.id === current?.team && project.id === current.project}
                      onClick={() => props.onShow(team.id, project.id)}
                    >
                      <bdi>{project.name}</bdi>
                    </button>
                  </li>
                ))}
              {team.id === current?.team && team.access !== "read" && (
                <li>
                  <AddForm label="New project" onAdd={(name) => props.onAddProject(team.id, name)} />
                </li>
              )}
            </ul>
          </li>
        ))}
      </ul>
      <AddForm label="New team" onAdd={props.onAdd} />
      <div className="me">
        <bdi>{all.names[all.me] ?? "No name"}</bdi>
        <button className="plain" onClick={() => void signOut()}>
          Sign out
        </button>
      </div>
    </nav>
  );
}

/** One text field with "Add". A refused text comes back into the empty field. */
function AddForm(props: { label: string; multiline?: boolean; onAdd: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const add = (event: FormEvent) => {
    event.preventDefault();
    const sent = text.trim();
    if (!sent) return;
    setText("");
    void props.onAdd(sent).then((saved) => saved || setText((typed) => typed || sent));
  };
  const field = {
    "aria-label": props.label,
    placeholder: props.label,
    value: text,
    dir: "auto" as const,
    onChange: (e: { target: { value: string } }) => setText(e.target.value),
  };
  return (
    <form className="add" onSubmit={add}>
      {props.multiline ? <textarea rows={2} {...field} /> : <input {...field} />}
      <button type="submit" disabled={!text.trim()}>
        Add
      </button>
    </form>
  );
}

/** The tasks of a team, or those of one of its projects. */
function TeamView(props: {
  all: Everything;
  team: Team;
  project: Project | null;
  openId: string | null;
  onOpen: (task: string) => void;
  write: Write;
}) {
  const { all, team, project, write } = props;
  /** The groups that the person opened or closed. The others show their tasks unless these are finished. */
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [showStatuses, setShowStatuses] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const [showProject, setShowProject] = useState(false);
  const canWrite = team.access !== "read";
  const tasks = all.tasks.filter((task) => task.team_id === team.id && (!project || task.project_id === project.id));
  const sameCode = team.access === "owner" ? withSameCode(all.teams, team) : undefined;

  return (
    <>
      <header>
        <h1>
          <bdi>{(project ?? team).name}</bdi> {project && <bdi className="dim">{team.name}</bdi>}
        </h1>
        {!canWrite && <span className="dim">Read only</span>}
        {project && canWrite && (
          <button className="plain" aria-expanded={showProject} onClick={() => setShowProject(!showProject)}>
            Edit
          </button>
        )}
        {!project && (
          <button className="plain" aria-expanded={showPeople} onClick={() => setShowPeople(!showPeople)}>
            People <span className="dim">{team.members.length + 1}</span>
          </button>
        )}
        {!project && team.access === "owner" && (
          <button className="plain" aria-expanded={showStatuses} onClick={() => setShowStatuses(!showStatuses)}>
            Statuses
          </button>
        )}
      </header>
      {project && showProject && <ProjectSettings project={project} write={write} />}
      {!project && sameCode && (
        <p role="status">
          <bdi>{sameCode.name}</bdi> also has the code {team.code}.{" "}
          <button className="plain" onClick={() => setShowPeople(true)}>
            Change
          </button>
        </p>
      )}
      {showPeople && <People all={all} team={team} write={write} />}
      {showStatuses && <StatusSettings tasks={tasks} team={team} write={write} />}
      {canWrite && (
        <AddForm
          label="New task"
          onAdd={(title) => addTask(write, team, title, { project_id: project?.id ?? null, parent_id: null })}
        />
      )}
      {tasks.length === 0 && <p className="dim">No tasks</p>}
      {[...team.statuses.list, ...team.statuses.removed].map((status) => {
        const group = tasks.filter((task) => statusOf(team.statuses, task.status) === status);
        if (group.length === 0) return null;
        const shown = folds[status.id] ?? !status.done;
        return (
          <section key={status.id}>
            <h2>
              <button
                className="fold"
                aria-expanded={shown}
                onClick={() => setFolds({ ...folds, [status.id]: !shown })}
              >
                <bdi>{status.name}</bdi> <span className="dim">{group.length}</span>
              </button>
            </h2>
            {shown && (
              <ul className="tasks">
                {group.map((task) => (
                  <TaskRow
                    key={task.id}
                    all={all}
                    task={task}
                    open={task.id === props.openId}
                    onOpen={() => props.onOpen(task.id)}
                    onToggle={
                      canWrite
                        ? () => void changeTask(write, task, { status: toggled(team, task) })
                        : undefined
                    }
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </>
  );
}

function isDone(all: Everything, task: Task): boolean {
  const team = all.teams.find((p) => p.id === task.team_id);
  return team !== undefined && statusOf(team.statuses, task.status).done;
}

function TaskId({ all, task }: { all: Everything; task: Task }) {
  return <bdi className="dim task-id">{labelOf(all.teams.find((p) => p.id === task.team_id), task)}</bdi>;
}

function Circle({ all, task, onToggle }: { all: Everything; task: Task; onToggle?: (() => void) | undefined }) {
  const done = isDone(all, task);
  return (
    <button
      className={`circle${done ? " done" : ""}`}
      role="checkbox"
      aria-checked={done}
      aria-label={`${task.title}: done`}
      disabled={!onToggle}
      onClick={onToggle}
    />
  );
}

function TaskRow(props: {
  all: Everything;
  task: Task;
  open: boolean;
  detail?: string | null;
  onOpen: () => void;
  onToggle?: (() => void) | undefined;
}) {
  const { all, task } = props;
  const of = (entries: { task_id: string }[], one: string, many: string) => {
    const count = entries.filter((entry) => entry.task_id === task.id).length;
    return count === 0 ? [] : [count === 1 ? `1 ${one}` : `${count} ${many}`];
  };
  const extras = [...of(all.attachments, "file", "files"), ...of(all.comments, "comment", "comments")];
  const parts = all.tasks.filter((other) => other.parent_id === task.id);
  const parent = all.tasks.find((other) => other.id === task.parent_id);
  const detail = props.detail ?? (parent && `Part of ${parent.title}`);
  return (
    <li className={`${isDone(all, task) ? "done" : ""}${props.open ? " open" : ""}`}>
      <Circle all={all} task={task} onToggle={props.onToggle} />
      <button className="title" onClick={props.onOpen}>
        <TaskId all={all} task={task} />
        <span className="text">
          <bdi>{task.title}</bdi>
          {detail && <span className="excerpt dim">{detail}</span>}
        </span>
        {parts.length > 0 && (
          <span className="dim">
            {parts.filter((part) => isDone(all, part)).length}/{parts.length} subtasks
          </span>
        )}
        {extras.length > 0 && <span className="dim">{extras.join(" · ")}</span>}
        {task.assignee && <bdi className="assignee">{all.names[task.assignee] ?? "No name"}</bdi>}
      </button>
    </li>
  );
}

function Results(props: {
  all: Everything;
  query: string;
  openId: string | null;
  onOpen: (task: string) => void;
}) {
  const [found, setFound] = useState<Found>({});
  const words = wordsOf(props.query).join(" ");
  // Titles and file names answer at once, and the server finds the words in notes and comments.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => void api.find(words).then((next) => current && setFound(next), () => {}), 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [words]);
  const hits = search(props.all, props.query, found);
  return (
    <>
      <header>
        <h1>Search</h1>
      </header>
      {hits.length === 0 && <p className="dim">No tasks found</p>}
      <ul className="tasks">
        {hits.map(({ task, team, excerpt }) => (
          <TaskRow
            key={task.id}
            all={props.all}
            task={task}
            detail={excerpt ? `${team} · ${excerpt}` : team}
            open={task.id === props.openId}
            onOpen={() => props.onOpen(task.id)}
          />
        ))}
      </ul>
    </>
  );
}

function People({ all, team, write }: { all: Everything; team: Team; write: Write }) {
  const isOwner = team.access === "owner";
  const others = all.people.filter(
    (person) => person !== team.owner && !team.members.some((m) => m.person === person),
  );
  const nameOf = (person: string) => all.names[person] ?? "No name";
  const setMember = (person: string, canWrite: boolean) =>
    void write(
      () => api.setMember(team.id, person, canWrite),
      (shown) => ({
        ...shown,
        teams: shown.teams.map((p) => {
          if (p.id !== team.id) return p;
          const known = p.members.some((m) => m.person === person);
          const members = known
            ? p.members.map((m) => (m.person === person ? { person, canWrite } : m))
            : [...p.members, { person, canWrite }];
          return { ...p, members };
        }),
      }),
    );
  return (
    <section className="people" aria-label="People">
      <ul>
        <li>
          <bdi>{nameOf(team.owner)}</bdi>
          <span className="dim">Owner</span>
        </li>
        {team.members.map(({ person, canWrite }) => (
          <li key={person}>
            <bdi>{nameOf(person)}</bdi>
            {isOwner ? (
              <>
                <select
                  aria-label={`Access of ${nameOf(person)}`}
                  value={canWrite ? "write" : "read"}
                  onChange={(e) => setMember(person, e.target.value === "write")}
                >
                  <option value="read">Can read</option>
                  <option value="write">Can write</option>
                </select>
                <button
                  className="plain"
                  aria-label={`Remove ${nameOf(person)}`}
                  onClick={() => void write(() => api.removeMember(team.id, person))}
                >
                  Remove
                </button>
              </>
            ) : (
              <span className="dim">{canWrite ? "Can write" : "Can read"}</span>
            )}
          </li>
        ))}
      </ul>
      {isOwner && others.length > 0 && (
        <select
          aria-label="Add a person"
          value=""
          onChange={(e) => setMember(e.target.value, true)}
        >
          <option value="" disabled>
            Add a person
          </option>
          {others.map((person) => (
            <option key={person} value={person}>
              {nameOf(person)}
            </option>
          ))}
        </select>
      )}
      {isOwner && <OwnerActions team={team} write={write} />}
    </section>
  );
}

/** The name and the deletion of a project, for everybody who can write in its team. */
function ProjectSettings({ project, write }: { project: Project; write: Write }) {
  const isThis = ({ id, team_id }: Project) => id === project.id && team_id === project.team_id;
  return (
    <section className="people" aria-label="Project">
      <div className="project-actions">
        <Draft
          label="Project name"
          value={project.name}
          onSave={(name) => (name.trim() ? write(() => api.renameProject(project, name)) : Promise.resolve())}
        />
        <Deletion
          label="Delete project"
          question="Delete this project? Its tasks stay."
          onDelete={() =>
            void write(
              () => api.deleteProject(project),
              (shown) => ({ ...shown, projects: shown.projects.filter((other) => !isThis(other)) }),
            )
          }
        />
      </div>
    </section>
  );
}

/** The names, the order and the meaning of a team's statuses, for its owner. */
function StatusSettings({ tasks, team, write }: { tasks: Task[]; team: Team; write: Write }) {
  const { list, start } = team.statuses;
  const save = (change: Partial<Statuses>) => {
    const next = { ...team.statuses, ...change };
    return write(
      () => api.setStatuses(team.id, next),
      (shown) => ({
        ...shown,
        teams: shown.teams.map((p) => (p.id === team.id ? { ...p, statuses: next } : p)),
      }),
    );
  };
  const move = (from: number, to: number) => {
    const next = [...list];
    next.splice(to, 0, ...next.splice(from, 1));
    void save({ list: next });
  };
  return (
    <section className="people statuses" aria-label="Statuses">
      <ul>
        {list.map((status, i) => {
          const count = tasks.filter((task) => statusOf(team.statuses, task.status) === status).length;
          const onlyDone = status.done && list.filter((s) => s.done).length === 1;
          const needed = status.id === start || onlyDone;
          return (
            <li key={status.id}>
              <button className="plain" aria-label={`Move ${status.name} up`} disabled={i === 0} onClick={() => move(i, i - 1)}>
                ↑
              </button>
              <button
                className="plain"
                aria-label={`Move ${status.name} down`}
                disabled={i === list.length - 1}
                onClick={() => move(i, i + 1)}
              >
                ↓
              </button>
              <Draft
                label="Status name"
                value={status.name}
                onSave={(name) =>
                  name.trim()
                    ? save({ list: list.map((s) => (s.id === status.id ? { ...s, name: name.trim() } : s)) })
                    : Promise.resolve()
                }
              />
              <label>
                <input
                  type="checkbox"
                  checked={status.done}
                  disabled={needed}
                  onChange={() => void save({ list: list.map((s) => (s === status ? { ...s, done: !s.done } : s)) })}
                />{" "}
                Finished
              </label>
              {count > 0 ? (
                <span className="dim">{count === 1 ? "1 task" : `${count} tasks`}</span>
              ) : (
                <button
                  className="plain"
                  aria-label={`Remove ${status.name}`}
                  disabled={needed}
                  onClick={() => void save({ list: list.filter((s) => s !== status) })}
                >
                  Remove
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {list.length < MAX_STATUSES && (
        <AddForm
          label="New status"
          onAdd={(name) => {
            const at = list.findIndex((status) => status.done);
            return save({ list: list.toSpliced(at, 0, { id: crypto.randomUUID(), name, done: false }) });
          }}
        />
      )}
      <label className="field">
        <span>New tasks start in</span>
        <select value={start} onChange={(e) => void save({ start: e.target.value })}>
          {list
            .filter((status) => !status.done)
            .map((status) => (
              <option key={status.id} value={status.id}>
                {status.name}
              </option>
            ))}
        </select>
      </label>
    </section>
  );
}

/** A button that asks before it deletes. */
function Deletion({ label, question, onDelete }: { label: string; question: string; onDelete: () => void }) {
  const [asking, setAsking] = useState(false);
  return asking ? (
    <p>
      {question}{" "}
      <button className="delete" onClick={onDelete}>
        {label}
      </button>{" "}
      <button className="plain" onClick={() => setAsking(false)}>
        Cancel
      </button>
    </p>
  ) : (
    <button className="delete" onClick={() => setAsking(true)}>
      {label}
    </button>
  );
}

function OwnerActions({ team, write }: { team: Team; write: Write }) {
  return (
    <div className="owner-actions">
      <Draft
        label="Team name"
        value={team.name}
        onSave={(name) => (name.trim() ? write(() => api.renameTeam(team.id, name)) : Promise.resolve())}
      />
      <label className="field">
        <span>Task IDs start with</span>
        <Draft
          label="Team code"
          className="code"
          value={team.code}
          onSave={(code) => (code.trim() ? write(() => api.setCode(team.id, code)) : Promise.resolve())}
        />
      </label>
      <Deletion
        label="Delete team"
        question="Delete this team and its tasks for everyone?"
        onDelete={() => void write(() => api.deleteTeam(team.id))}
      />
    </div>
  );
}

function Detail(props: {
  all: Everything;
  task: Task;
  team: Team;
  write: Write;
  onOpen: (task: string) => void;
  onClose: () => void;
}) {
  const { all, task, team, write } = props;
  const canWrite = team.access !== "read";
  const current = statusOf(team.statuses, task.status);
  const projects = all.projects.filter((project) => project.team_id === team.id);
  const { texts, changeTexts, failed, load } = useTexts(all, task);
  const change = (patch: TaskChange) => changeTask(write, task, patch);
  const readers = [team.owner, ...team.members.map((m) => m.person)];
  const parent = all.tasks.find((t) => t.id === task.parent_id) ?? null;
  const parts = all.tasks.filter((t) => t.parent_id === task.id);
  const related = all.relations.flatMap(({ a, b, team: keeper }) => {
    const other = a === task.id ? b : b === task.id ? a : null;
    return all.tasks
      .filter((t) => t.id === other)
      .map((t) => ({ other: t, keeper: all.teams.find((p) => p.id === keeper) }));
  });
  const below = partsBelow(all.tasks, task.id);
  const comments = all.comments.filter((comment) => comment.task_id === task.id);
  return (
    <aside aria-label="Task">
      <div className="bar">
        <button className="plain" onClick={props.onClose}>
          Close
        </button>
        <TaskId all={all} task={task} />
        {canWrite && (
          <button
            className="delete"
            onClick={() => {
              props.onClose();
              void write(
                () => api.deleteTask(task),
                (shown) => ({
                  ...shown,
                  tasks: shown.tasks
                    .filter((t) => t.id !== task.id)
                    .map((t) => (t.parent_id === task.id ? { ...t, parent_id: null } : t)),
                }),
              );
            }}
          >
            Delete
          </button>
        )}
      </div>
      <Draft
        label="Title"
        className="title-field"
        value={task.title}
        readOnly={!canWrite}
        onSave={(title) => (title.trim() ? change({ title }) : Promise.resolve())}
      />
      <label className="field">
        <span>Status</span>
        <select
          value={current.id}
          disabled={!canWrite}
          onChange={(e) => void change({ status: e.target.value })}
        >
          {!team.statuses.list.includes(current) && (
            <option value={current.id} disabled>
              {current.name}
            </option>
          )}
          {team.statuses.list.map((status) => (
            <option key={status.id} value={status.id}>
              {status.name}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Assignee</span>
        <select
          value={task.assignee ?? ""}
          disabled={!canWrite}
          onChange={(e) => void change({ assignee: e.target.value || null })}
        >
          <option value="">Nobody</option>
          {readers.map((person) => (
            <option key={person} value={person}>
              {all.names[person] ?? "No name"}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Project</span>
        <select
          value={projects.some((p) => p.id === task.project_id) ? task.project_id! : ""}
          disabled={!canWrite}
          onChange={(e) => void change({ project_id: e.target.value || null })}
        >
          <option value="">None</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
      {failed && !texts && (
        <p className="error" role="alert">
          The notes did not load.{" "}
          <button className="plain" onClick={() => void load()}>
            Try again
          </button>
        </p>
      )}
      {texts && (canWrite || texts.notes) && (
        <Draft
          label="Notes"
          multiline
          value={texts.notes ?? ""}
          readOnly={!canWrite}
          onSave={async (typed) => {
            const notes = typed.trim() ? typed : null;
            const saved = await change({ notes });
            if (saved) changeTexts((shown) => ({ ...shown, notes }));
            return saved;
          }}
        />
      )}
      <Files
        key={task.id}
        task={task}
        files={all.attachments.filter((attachment) => attachment.task_id === task.id)}
        canWrite={canWrite}
        write={write}
      />
      {(canWrite || parent) && <h2>Parent task</h2>}
      {parent ? (
        <ul className="tasks">
          <TaskLink
            all={all}
            task={parent}
            onOpen={props.onOpen}
            onRemove={canWrite ? () => void change({ parent_id: null }) : undefined}
          />
        </ul>
      ) : (
        canWrite && (
          <TaskPicker
            all={all}
            label="Find a parent task"
            tasks={all.tasks.filter((t) => t.team_id === team.id && !below.has(t.id))}
            onPick={(parent) => void change({ parent_id: parent.id })}
          />
        )
      )}
      {(canWrite || parts.length > 0) && <h2>Subtasks</h2>}
      <ul className="tasks">
        {parts.map((part) => (
          <TaskLink
            key={part.id}
            all={all}
            task={part}
            onOpen={props.onOpen}
            onToggle={canWrite ? () => void changeTask(write, part, { status: toggled(team, part) }) : undefined}
            onRemove={canWrite ? () => void changeTask(write, part, { parent_id: null }) : undefined}
          />
        ))}
      </ul>
      {canWrite && <AddForm label="New subtask" onAdd={(title) => addTask(write, team, title, { project_id: task.project_id, parent_id: task.id })} />}
      {(canWrite || related.length > 0) && <h2>Related tasks</h2>}
      <ul className="tasks">
        {related.map(({ other, keeper }) => (
          <TaskLink
            key={other.id}
            all={all}
            task={other}
            note={keeper && other.team_id !== task.team_id ? `Writers of ${keeper.name} can remove it` : undefined}
            onOpen={props.onOpen}
            onRemove={
              keeper && keeper.access !== "read"
                ? () =>
                    void write(
                      () => api.unrelate(task, other),
                      (shown) => {
                        const { a, b } = relationOf(task.id, other.id);
                        return { ...shown, relations: shown.relations.filter((r) => r.a !== a || r.b !== b) };
                      },
                    )
                : undefined
            }
          />
        ))}
      </ul>
      {canWrite && (
        <TaskPicker
          all={all}
          label="Find a related task"
          tasks={all.tasks.filter((t) => t.id !== task.id && !related.some(({ other }) => other.id === t.id))}
          onPick={(other) =>
            void write(
              () => api.relate(task, other),
              (shown) => ({ ...shown, relations: [...shown.relations, { ...relationOf(task.id, other.id), team: task.team_id }] }),
            )
          }
        />
      )}
      {(canWrite || comments.length > 0) && <h2>Comments</h2>}
      <ul className="comments">
        {comments.map((comment) => (
          <li key={comment.id}>
            <div className="bar">
              <span>
                <bdi className="author">{all.names[comment.created_by] ?? "No name"}</bdi>{" "}
                <time className="dim" dateTime={comment.created_at}>
                  {new Date(comment.created_at).toLocaleString(undefined, {
                    dateStyle: "medium",
                    timeStyle: "short",
                  })}
                </time>
              </span>
              {canWrite && (comment.created_by === all.me || team.access === "owner") && (
                <button
                  className="plain"
                  aria-label="Delete comment"
                  onClick={() =>
                    void write(
                      () => api.deleteComment(team.id, comment.id),
                      (shown) => ({ ...shown, comments: shown.comments.filter((c) => c.id !== comment.id) }),
                    )
                  }
                >
                  Delete
                </button>
              )}
            </div>
            <p dir="auto">{texts?.comments[comment.id]}</p>
          </li>
        ))}
      </ul>
      {canWrite && texts && (
        <AddForm
          label="New comment"
          multiline
          onAdd={(text) => {
            const comment = { id: crypto.randomUUID(), text };
            changeTexts((shown) => ({ ...shown, comments: { ...shown.comments, [comment.id]: text } }));
            return write(
              () => api.addComment(task, comment),
              (shown) => ({
                ...shown,
                comments: [
                  ...shown.comments,
                  { id: comment.id, task_id: task.id, created_at: new Date().toISOString(), created_by: shown.me },
                ],
              }),
            );
          }}
        />
      )}
    </aside>
  );
}

/** Another task in the open task: a click opens it. */
function TaskLink(props: {
  all: Everything;
  task: Task;
  note?: string | undefined;
  onOpen: (task: string) => void;
  onToggle?: (() => void) | undefined;
  onRemove?: (() => void) | undefined;
}) {
  const { all, task } = props;
  const team = all.teams.find((p) => p.id === task.team_id);
  return (
    <li className={isDone(all, task) ? "done" : ""}>
      {props.onToggle && <Circle all={all} task={task} onToggle={props.onToggle} />}
      <button className="title" onClick={() => props.onOpen(task.id)}>
        <TaskId all={all} task={task} />
        <span className="text">
          <bdi>{task.title}</bdi>
          {props.note && <span className="excerpt dim">{props.note}</span>}
        </span>
        {team && <bdi className="dim">{statusOf(team.statuses, task.status).name}</bdi>}
      </button>
      {props.onRemove && (
        <button className="plain" aria-label={`Remove ${task.title}`} onClick={props.onRemove}>
          Remove
        </button>
      )}
    </li>
  );
}

const PICKER_LENGTH = 8;

/** A field that offers the tasks whose ID or title holds every typed word. */
function TaskPicker(props: { all: Everything; label: string; tasks: Task[]; onPick: (task: Task) => void }) {
  const [text, setText] = useState("");
  const words = text.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const teamOf = (task: Task) => props.all.teams.find((p) => p.id === task.team_id);
  const hits = props.tasks.filter((task) => words.every((word) => headOf(teamOf(task), task).includes(word)));
  return (
    <div className="picker">
      <input
        type="search"
        aria-label={props.label}
        placeholder={props.label}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {words.length > 0 && hits.length === 0 && <p className="dim">No tasks found</p>}
      {words.length > 0 && (
        <ul>
          {hits.slice(0, PICKER_LENGTH).map((task) => (
            <li key={task.id}>
              <button
                onClick={() => {
                  setText("");
                  props.onPick(task);
                }}
              >
                <TaskId all={props.all} task={task} /> <bdi>{task.title}</bdi>{" "}
                <bdi className="dim">{teamOf(task)?.name}</bdi>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A text that saves half a second after the last key, and at once when the focus leaves. */
function Draft(props: {
  label: string;
  value: string;
  className?: string;
  multiline?: boolean;
  readOnly?: boolean;
  onSave: (value: string) => Promise<unknown>;
}) {
  // While a draft exists, another person's change of the same field does not replace the text.
  const [draft, setDraft] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef<string | null>(null);
  const save = useRef(props.onSave);
  save.current = props.onSave;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const text = unsaved.current;
    unsaved.current = null;
    // A refused text stays in the field, and the next save sends it again.
    if (text !== null && (await save.current(text)) === false) unsaved.current ??= text;
  }, []);
  useEffect(() => () => void flush(), [flush]);

  const field = {
    "aria-label": props.label,
    placeholder: props.label,
    className: props.className,
    readOnly: props.readOnly,
    dir: "auto" as const,
    value: draft ?? props.value,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      unsaved.current = e.target.value;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 500);
    },
    onBlur: () => void flush().then(() => unsaved.current === null && setDraft(null)),
  };
  return props.multiline ? <textarea rows={6} {...field} /> : <input {...field} />;
}
