import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, Refused, signInUrl, signOut } from "./api";
import { search } from "./search";
import { STATUSES, type Everything, type Project, type Status, type Task, type TaskChange } from "./shared";

const STATUS_NAMES: Record<Status, string> = { todo: "To do", doing: "In progress", done: "Done" };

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
      next = await api.all();
    } catch (e) {
      // A person who lost the app must not keep reading the projects here.
      if (e instanceof Refused && e.status === 403) {
        stored.current = null;
        setAll(null);
      }
      throw e;
    }
    if (mine !== latest.current) return;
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

const changeTask = (write: Write, task: Task, change: TaskChange) =>
  write(
    () => api.changeTask(task.id, change),
    (shown) => ({ ...shown, tasks: shown.tasks.map((t) => (t.id === task.id ? { ...t, ...change } : t)) }),
  );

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

  const project = all.projects.find((p) => p.id === projectId) ?? all.projects[0] ?? null;
  const task = all.tasks.find((t) => t.id === taskId) ?? null;
  const taskProject = task && all.projects.find((p) => p.id === task.project_id);
  const show = (id: string) => {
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
          const id = crypto.randomUUID();
          const saving = write(
            () => api.addProject({ id, name }),
            (shown) => ({
              ...shown,
              projects: [...shown.projects, { id, name, owner: shown.me, access: "owner", members: [] }],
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
  const [showDone, setShowDone] = useState(false);
  const [showPeople, setShowPeople] = useState(false);
  const canWrite = project.access !== "read";
  const tasks = all.tasks.filter((task) => task.project_id === project.id);

  return (
    <>
      <header>
        <h1><bdi>{project.name}</bdi></h1>
        {!canWrite && <span className="dim">Read only</span>}
        <button className="plain" aria-expanded={showPeople} onClick={() => setShowPeople(!showPeople)}>
          People <span className="dim">{project.members.length + 1}</span>
        </button>
      </header>
      {showPeople && <People all={all} project={project} write={write} />}
      {canWrite && (
        <AddForm
          label="New task"
          onAdd={(title) => {
            const task = { id: crypto.randomUUID(), title };
            return write(
              () => api.addTask(project.id, task),
              (shown) => ({
                ...shown,
                tasks: [
                  ...shown.tasks,
                  { ...task, project_id: project.id, notes: null, status: "todo", assignee: null, created_at: new Date().toISOString() },
                ],
              }),
            );
          }}
        />
      )}
      {tasks.length === 0 && <p className="dim">No tasks</p>}
      {(["doing", "todo", "done"] as const).map((status) => {
        const group = tasks.filter((task) => task.status === status);
        if (group.length === 0) return null;
        const count = <span className="dim">{group.length}</span>;
        return (
          <section key={status}>
            <h2>
              {status === "done" ? (
                <button className="fold" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
                  {STATUS_NAMES.done} {count}
                </button>
              ) : (
                <>{STATUS_NAMES[status]} {count}</>
              )}
            </h2>
            {(status !== "done" || showDone) && (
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
                        ? () => void changeTask(write, task, { status: task.status === "done" ? "todo" : "done" })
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

function TaskRow(props: {
  all: Everything;
  task: Task;
  open: boolean;
  detail?: string | null;
  onOpen: () => void;
  onToggle?: (() => void) | undefined;
}) {
  const { all, task } = props;
  const comments = all.comments.filter((comment) => comment.task_id === task.id).length;
  return (
    <li className={`${task.status}${props.open ? " open" : ""}`}>
      <button
        className={`circle ${task.status}`}
        role="checkbox"
        aria-checked={task.status === "done"}
        aria-label={`${task.title}: done`}
        disabled={!props.onToggle}
        onClick={props.onToggle}
      />
      <button className="title" onClick={props.onOpen}>
        <span className="text">
          <bdi>{task.title}</bdi>
          {props.detail && <span className="excerpt dim">{props.detail}</span>}
        </span>
        {comments > 0 && <span className="dim">{comments === 1 ? "1 comment" : `${comments} comments`}</span>}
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
  const hits = search(props.all, props.query);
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

function OwnerActions({ project, write }: { project: Project; write: Write }) {
  const [asking, setAsking] = useState(false);
  return (
    <div className="owner-actions">
      <Draft
        label="Project name"
        value={project.name}
        onSave={(name) => (name.trim() ? write(() => api.renameProject(project.id, name)) : Promise.resolve())}
      />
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
  onClose: () => void;
}) {
  const { all, task, project, write } = props;
  const canWrite = project.access !== "read";
  const change = (patch: TaskChange) => changeTask(write, task, patch);
  const readers = [project.owner, ...project.members.map((m) => m.person)];
  const comments = all.comments.filter((comment) => comment.task_id === task.id);
  return (
    <aside aria-label="Task">
      <div className="bar">
        <button className="plain" onClick={props.onClose}>
          Close
        </button>
        {canWrite && (
          <button
            className="delete"
            onClick={() => {
              props.onClose();
              void write(
                () => api.deleteTask(task.id),
                (shown) => ({ ...shown, tasks: shown.tasks.filter((t) => t.id !== task.id) }),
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
      <div className="field" role="radiogroup" aria-label="Status">
        {STATUSES.map((status) => (
          <button
            key={status}
            role="radio"
            aria-checked={task.status === status}
            disabled={!canWrite}
            onClick={() => void change({ status })}
          >
            {STATUS_NAMES[status]}
          </button>
        ))}
      </div>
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
      {(canWrite || task.notes) && (
        <Draft
          label="Notes"
          multiline
          value={task.notes ?? ""}
          readOnly={!canWrite}
          onSave={(notes) => change({ notes: notes.trim() ? notes : null })}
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
                      () => api.deleteComment(comment.id),
                      (shown) => ({ ...shown, comments: shown.comments.filter((c) => c.id !== comment.id) }),
                    )
                  }
                >
                  Delete
                </button>
              )}
            </div>
            <p dir="auto">{comment.text}</p>
          </li>
        ))}
      </ul>
      {canWrite && (
        <AddForm
          label="New comment"
          multiline
          onAdd={(text) => {
            const comment = { id: crypto.randomUUID(), text };
            return write(
              () => api.addComment(task.id, comment),
              (shown) => ({
                ...shown,
                comments: [
                  ...shown.comments,
                  { ...comment, task_id: task.id, created_at: new Date().toISOString(), created_by: shown.me },
                ],
              }),
            );
          }}
        />
      )}
    </aside>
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
