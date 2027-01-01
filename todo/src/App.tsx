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

/** Whether the server answered the question for the first project. A deleted one does not come back. */
let askedForFirst = false;

/** Reads all projects, and has the server create and number what is missing. */
async function loadEverything(): Promise<Everything> {
  const all = await api.all();
  const missing = toSettle(all);
  if (!missing || (askedForFirst && !missing.unfinished && Object.keys(missing.tasks).length === 0)) return all;
  // Without an answer, the page shows what it has, and the next load asks again.
  const settled = await api.settle(missing).catch(() => null);
  if (!settled) return all;
  askedForFirst = true;
  if (settled.changed) return api.all();
  const numberOf = (task: Task) => task.number ?? settled.numbers[task.project_id]?.[task.id] ?? null;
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
      // A person who lost the app must not keep reading the projects here.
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

/** The project that this person opened last in this browser. */
const lastProjectKey = (me: string) => `todo:project:${me}`;

/** The notes and the comments' texts of the open task. They load again with each new answer of the server. */
function useTexts(all: Everything, { id, project_id }: Task) {
  const [texts, setTexts] = useState<Texts | null>(null);
  const [failed, setFailed] = useState(false);
  const comments = all.comments.filter((comment) => comment.task_id === id).map((comment) => comment.id).join(" ");
  const latest = useRef(0);
  const load = useCallback(async () => {
    const mine = ++latest.current;
    const next = await api.textsOf({ id, project_id }).catch(() => null);
    // Notes that were saved in the meantime are newer than this answer.
    if (mine !== latest.current) return;
    setFailed(next === null);
    // A comment of this page that has not reached the server keeps its text.
    if (next) setTexts((shown) => ({ notes: next.notes, comments: { ...shown?.comments, ...next.comments } }));
  }, [id, project_id]);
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
function toggled(project: Project, task: Task): string {
  const { list, start } = project.statuses;
  if (statusOf(project.statuses, task.status).done) return start;
  const finished = list.filter((status) => status.done);
  return (finished.find((status) => status.id === "done") ?? finished[0])?.id ?? start;
}

const addTask = (write: Write, project: Project, title: string, parent: string | null) => {
  const task = { id: crypto.randomUUID(), title, ...(parent ? { parent_id: parent } : {}) };
  return write(
    () => api.addTask(project.id, task),
    (shown) => ({
      ...shown,
      tasks: [
        ...shown.tasks,
        {
          ...task,
          number: null,
          project_id: project.id,
          status: project.statuses.start,
          assignee: null,
          parent_id: parent,
          created_at: new Date().toISOString(),
        },
      ],
    }),
  );
};

export function App() {
  const { all, problem, clearProblem, write } = useEverything();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** On a narrow window, the list of projects and the project take turns. */
  const [listShown, setListShown] = useState(false);
  if (!all) {
    return problem ? (
      <p className="error" role="alert">{problem.text}</p>
    ) : (
      <p className="loading dim" role="status">Loading</p>
    );
  }

  const wanted = projectId ?? localStorage.getItem(lastProjectKey(all.me));
  const project = all.projects.find((p) => p.id === wanted) ?? all.projects[0] ?? null;
  const task = all.tasks.find((t) => t.id === taskId) ?? null;
  const taskProject = task && all.projects.find((p) => p.id === task.project_id);
  const show = (id: string) => {
    localStorage.setItem(lastProjectKey(all.me), id);
    setProjectId(id);
    setTaskId(null);
    setQuery("");
    setListShown(false);
  };
  const searching = query.trim() !== "";

  return (
    <div className={`app${task ? " with-detail" : ""}${listShown ? " list-shown" : ""}`}>
      <Sidebar
        all={all}
        current={searching ? null : (project?.id ?? null)}
        query={query}
        onQuery={(text) => {
          setQuery(text);
          setListShown(false);
        }}
        onShow={show}
        onAdd={async (name) => {
          const id = newGroupId();
          const saving = write(
            () => api.addProject({ id, name }),
            (shown) => ({
              ...shown,
              projects: [...shown.projects, { id, name, code: codeFrom(name), owner: shown.me, access: "owner", members: [], statuses: DEFAULT_STATUSES, unfinished: false }],
            }),
          );
          show(id);
          return saving;
        }}
      />
      <main>
        <button className="to-list" onClick={() => setListShown(true)}>
          Projects
        </button>
        {searching ? (
          <Results all={all} query={query} openId={taskId} onOpen={setTaskId} />
        ) : project ? (
          <ProjectView
            key={project.id}
            all={all}
            project={project}
            openId={taskId}
            onOpen={setTaskId}
            write={write}
          />
        ) : (
          <p className="dim">No projects</p>
        )}
      </main>
      {task && taskProject && (
        <Detail
          key={task.id}
          all={all}
          task={task}
          project={taskProject}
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
  current: string | null;
  query: string;
  onQuery: (query: string) => void;
  onShow: (project: string) => void;
  onAdd: (name: string) => Promise<boolean>;
}) {
  const { all } = props;
  return (
    <nav aria-label="Projects">
      <input
        type="search"
        aria-label="Search"
        placeholder="Search"
        value={props.query}
        onChange={(e) => props.onQuery(e.target.value)}
      />
      <ul>
        {all.projects.map((project) => (
          <li key={project.id}>
            <button
              className="project"
              aria-current={project.id === props.current}
              onClick={() => props.onShow(project.id)}
            >
              <bdi>{project.name}</bdi>
              {project.access !== "owner" && <bdi className="dim">{all.names[project.owner]}</bdi>}
            </button>
          </li>
        ))}
      </ul>
      <AddForm label="New project" onAdd={props.onAdd} />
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

function ProjectView(props: {
  all: Everything;
  project: Project;
  openId: string | null;
  onOpen: (task: string) => void;
  write: Write;
}) {
  const { all, project, write } = props;
  /** The groups that the person opened or closed. The others show their tasks unless these are finished. */
  const [folds, setFolds] = useState<Record<string, boolean>>({});
  const [showStatuses, setShowStatuses] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const canWrite = project.access !== "read";
  const tasks = all.tasks.filter((task) => task.project_id === project.id);
  const sameCode = project.access === "owner" ? withSameCode(all.projects, project) : undefined;

  return (
    <>
      <header>
        <h1><bdi>{project.name}</bdi></h1>
        {!canWrite && <span className="dim">Read only</span>}
        <button className="plain" aria-expanded={showPeople} onClick={() => setShowPeople(!showPeople)}>
          People <span className="dim">{project.members.length + 1}</span>
        </button>
        {project.access === "owner" && (
          <button className="plain" aria-expanded={showStatuses} onClick={() => setShowStatuses(!showStatuses)}>
            Statuses
          </button>
        )}
      </header>
      {sameCode && (
        <p role="status">
          <bdi>{sameCode.name}</bdi> also has the code {project.code}.{" "}
          <button className="plain" onClick={() => setShowPeople(true)}>
            Change
          </button>
        </p>
      )}
      {showPeople && <People all={all} project={project} write={write} />}
      {showStatuses && <StatusSettings tasks={tasks} project={project} write={write} />}
      {canWrite && (
        <AddForm
          label="New task"
          onAdd={(title) => addTask(write, project, title, null)}
        />
      )}
      {tasks.length === 0 && <p className="dim">No tasks</p>}
      {[...project.statuses.list, ...project.statuses.removed].map((status) => {
        const group = tasks.filter((task) => statusOf(project.statuses, task.status) === status);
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
                        ? () => void changeTask(write, task, { status: toggled(project, task) })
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
  const project = all.projects.find((p) => p.id === task.project_id);
  return project !== undefined && statusOf(project.statuses, task.status).done;
}

function TaskId({ all, task }: { all: Everything; task: Task }) {
  return <bdi className="dim task-id">{labelOf(all.projects.find((p) => p.id === task.project_id), task)}</bdi>;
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
        {hits.map(({ task, project, excerpt }) => (
          <TaskRow
            key={task.id}
            all={props.all}
            task={task}
            detail={excerpt ? `${project} · ${excerpt}` : project}
            open={task.id === props.openId}
            onOpen={() => props.onOpen(task.id)}
          />
        ))}
      </ul>
    </>
  );
}

function People({ all, project, write }: { all: Everything; project: Project; write: Write }) {
  const isOwner = project.access === "owner";
  const others = all.people.filter(
    (person) => person !== project.owner && !project.members.some((m) => m.person === person),
  );
  const nameOf = (person: string) => all.names[person] ?? "No name";
  const setMember = (person: string, canWrite: boolean) =>
    void write(
      () => api.setMember(project.id, person, canWrite),
      (shown) => ({
        ...shown,
        projects: shown.projects.map((p) => {
          if (p.id !== project.id) return p;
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
          <bdi>{nameOf(project.owner)}</bdi>
          <span className="dim">Owner</span>
        </li>
        {project.members.map(({ person, canWrite }) => (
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
                  onClick={() => void write(() => api.removeMember(project.id, person))}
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
      {isOwner && <OwnerActions project={project} write={write} />}
    </section>
  );
}

/** The names, the order and the meaning of a project's statuses, for its owner. */
function StatusSettings({ tasks, project, write }: { tasks: Task[]; project: Project; write: Write }) {
  const { list, start } = project.statuses;
  const save = (change: Partial<Statuses>) => {
    const next = { ...project.statuses, ...change };
    return write(
      () => api.setStatuses(project.id, next),
      (shown) => ({
        ...shown,
        projects: shown.projects.map((p) => (p.id === project.id ? { ...p, statuses: next } : p)),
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
          const count = tasks.filter((task) => statusOf(project.statuses, task.status) === status).length;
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

function OwnerActions({ project, write }: { project: Project; write: Write }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="owner-actions">
      <Draft
        label="Project name"
        value={project.name}
        onSave={(name) => (name.trim() ? write(() => api.renameProject(project.id, name)) : Promise.resolve())}
      />
      <label className="field">
        <span>Task IDs start with</span>
        <Draft
          label="Project code"
          className="code"
          value={project.code}
          onSave={(code) => (code.trim() ? write(() => api.setCode(project.id, code)) : Promise.resolve())}
        />
      </label>
      {asking ? (
        <p>
          Delete this project and its tasks for everyone?{" "}
          <button className="delete" onClick={() => void write(() => api.deleteProject(project.id))}>
            Delete project
          </button>{" "}
          <button className="plain" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </p>
      ) : (
        <button className="delete" onClick={() => setAsking(true)}>
          Delete project
        </button>
      )}
    </div>
  );
}

function Detail(props: {
  all: Everything;
  task: Task;
  project: Project;
  write: Write;
  onOpen: (task: string) => void;
  onClose: () => void;
}) {
  const { all, task, project, write } = props;
  const canWrite = project.access !== "read";
  const current = statusOf(project.statuses, task.status);
  const { texts, changeTexts, failed, load } = useTexts(all, task);
  const change = (patch: TaskChange) => changeTask(write, task, patch);
  const readers = [project.owner, ...project.members.map((m) => m.person)];
  const parent = all.tasks.find((t) => t.id === task.parent_id) ?? null;
  const parts = all.tasks.filter((t) => t.parent_id === task.id);
  const related = all.relations.flatMap(({ a, b, project: keeper }) => {
    const other = a === task.id ? b : b === task.id ? a : null;
    return all.tasks
      .filter((t) => t.id === other)
      .map((t) => ({ other: t, keeper: all.projects.find((p) => p.id === keeper) }));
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
          {!project.statuses.list.includes(current) && (
            <option value={current.id} disabled>
              {current.name}
            </option>
          )}
          {project.statuses.list.map((status) => (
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
            tasks={all.tasks.filter((t) => t.project_id === project.id && !below.has(t.id))}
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
            onToggle={canWrite ? () => void changeTask(write, part, { status: toggled(project, part) }) : undefined}
            onRemove={canWrite ? () => void changeTask(write, part, { parent_id: null }) : undefined}
          />
        ))}
      </ul>
      {canWrite && <AddForm label="New subtask" onAdd={(title) => addTask(write, project, title, task.id)} />}
      {(canWrite || related.length > 0) && <h2>Related tasks</h2>}
      <ul className="tasks">
        {related.map(({ other, keeper }) => (
          <TaskLink
            key={other.id}
            all={all}
            task={other}
            note={keeper && other.project_id !== task.project_id ? `Writers of ${keeper.name} can remove it` : undefined}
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
              (shown) => ({ ...shown, relations: [...shown.relations, { ...relationOf(task.id, other.id), project: task.project_id }] }),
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
              {canWrite && (comment.created_by === all.me || project.access === "owner") && (
                <button
                  className="plain"
                  aria-label="Delete comment"
                  onClick={() =>
                    void write(
                      () => api.deleteComment(project.id, comment.id),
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
  const project = all.projects.find((p) => p.id === task.project_id);
  return (
    <li className={isDone(all, task) ? "done" : ""}>
      {props.onToggle && <Circle all={all} task={task} onToggle={props.onToggle} />}
      <button className="title" onClick={() => props.onOpen(task.id)}>
        <TaskId all={all} task={task} />
        <span className="text">
          <bdi>{task.title}</bdi>
          {props.note && <span className="excerpt dim">{props.note}</span>}
        </span>
        {project && <bdi className="dim">{statusOf(project.statuses, task.status).name}</bdi>}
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
  const projectOf = (task: Task) => props.all.projects.find((p) => p.id === task.project_id);
  const hits = props.tasks.filter((task) => words.every((word) => headOf(projectOf(task), task).includes(word)));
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
                <bdi className="dim">{projectOf(task)?.name}</bdi>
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
