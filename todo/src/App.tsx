import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "./api";
import { Files } from "./Files";
import { search } from "./search";
import { STATUSES, type Everything, type Project, type Status, type Task, type TaskChange } from "./shared";

const STATUS_NAMES: Record<Status, string> = { todo: "To do", doing: "In progress", done: "Done" };
/** No notice tells the page about another person's change, so an open page asks again. */
const LOAD_EVERY_MS = Number(import.meta.env.VITE_LOAD_EVERY_MS ?? 0);

type Write = (work: () => Promise<unknown>) => Promise<boolean>;

function useEverything() {
  const [all, setAll] = useState<Everything | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const shown = useRef("");

  const load = useCallback(async () => {
    const mine = ++latest.current;
    const next = await api.all();
    if (mine !== latest.current) return;
    const text = JSON.stringify(next);
    if (text === shown.current) return;
    shown.current = text;
    setAll(next);
  }, []);

  const write = useCallback<Write>(
    async (work) => {
      let saved = true;
      try {
        await work();
        setError(null);
      } catch (e) {
        saved = false;
        setError(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
      }
      await load().catch(() => {});
      return saved;
    },
    [load],
  );

  useEffect(() => {
    const quiet = () => void load().catch(() => {});
    void load().catch((e: Error) => setError(e.message));
    window.addEventListener("focus", quiet);
    const timer = LOAD_EVERY_MS
      ? setInterval(() => document.visibilityState === "visible" && quiet(), LOAD_EVERY_MS)
      : undefined;
    return () => {
      window.removeEventListener("focus", quiet);
      clearInterval(timer);
    };
  }, [load]);

  return { all, error, clearError: () => setError(null), write };
}

export function App() {
  const { all, error, clearError, write } = useEverything();
  const [projectId, setProjectId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** On a narrow window, the list of projects and the project take turns. */
  const [listShown, setListShown] = useState(false);
  if (!all) return error ? <p className="error" role="alert">{error}</p> : null;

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
          const saved = await write(() => api.addProject({ id, name }));
          if (saved) show(id);
          return saved;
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
      {error && (
        <div className="problem" role="alert">
          <span>{error}</span>
          <button className="plain" onClick={clearError}>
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
          onAdd={(title) => write(() => api.addTask(project.id, { id: crypto.randomUUID(), title }))}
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
                        ? () =>
                            void write(() =>
                              api.changeTask(task.id, { status: task.status === "done" ? "todo" : "done" }),
                            )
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
  const of = (entries: { task_id: string }[], one: string, many: string) => {
    const count = entries.filter((entry) => entry.task_id === task.id).length;
    return count === 0 ? [] : [count === 1 ? `1 ${one}` : `${count} ${many}`];
  };
  const extras = [...of(all.attachments, "file", "files"), ...of(all.comments, "comment", "comments")];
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
                  onChange={(e) =>
                    void write(() => api.setMember(project.id, person, e.target.value === "write"))
                  }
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
          onChange={(e) => void write(() => api.setMember(project.id, e.target.value, true))}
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
  const change = (patch: TaskChange) => write(() => api.changeTask(task.id, patch));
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
              void write(() => api.deleteTask(task.id));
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
      <Files
        task={task.id}
        files={all.attachments.filter((attachment) => attachment.task_id === task.id)}
        canWrite={canWrite}
        write={write}
      />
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
                  onClick={() => void write(() => api.deleteComment(comment.id))}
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
          onAdd={(text) => write(() => api.addComment(task.id, { id: crypto.randomUUID(), text }))}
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
    if (text !== null) await save.current(text);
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
