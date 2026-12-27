import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { OfflineData } from "@starkeep/app-client/browser";
import {
  addTask,
  changeTask,
  deleteTask,
  dueLabel,
  listTasks,
  type Status,
  type Task,
  type TaskChange,
} from "./tasks";
import { watchSamples } from "./try-hooks";

const STATUS_NAMES: Record<Status, string> = { todo: "To do", doing: "In progress", done: "Done" };
/** The offline copy reports no arriving change, so the page reads the copy again. */
const READ_EVERY_MS = 1_000;

function useTasks(data: OfflineData) {
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const shown = useRef("");
  const latest = useRef(0);

  const reload = useCallback(async () => {
    // Until the copy opens, a read goes to the network.
    if (data.status === "online-only" && !navigator.onLine) return;
    const mine = ++latest.current;
    try {
      const next = await listTasks(data);
      if (mine !== latest.current) return;
      const text = JSON.stringify(next);
      if (text !== shown.current) {
        shown.current = text;
        setTasks(next);
      }
    } catch {
      // The next read tries again.
    }
  }, [data]);

  const write = useCallback(
    async (work: () => Promise<unknown>) => {
      try {
        await work();
        setError(null);
      } catch (e) {
        setError(`Not saved. ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
      void reload();
      return true;
    },
    [reload],
  );

  useEffect(() => {
    void reload();
    const timer = setInterval(() => document.visibilityState === "visible" && void reload(), READ_EVERY_MS);
    const off = data.onChange(() => void reload());
    if (import.meta.env.VITE_TRY) watchSamples(data, () => void reload());
    return () => {
      clearInterval(timer);
      off();
    };
  }, [data, reload]);

  return { tasks, error, write };
}

/** How long the page waits for the offline copy before it works without one. */
const COPY_WAIT_MS = 8_000;

/** Whether writes have a place to go: the offline copy, or the network without one. */
function useReady(data: OfflineData): boolean {
  const [ready, setReady] = useState(data.status === "offline-ready");
  useEffect(() => {
    const update = () => data.status !== "online-only" && setReady(true);
    const timer = setTimeout(() => setReady(true), COPY_WAIT_MS);
    const off = data.onChange(update);
    update();
    return () => {
      clearTimeout(timer);
      off();
    };
  }, [data]);
  return ready;
}

function useSyncLine(data: OfflineData, ready: boolean): string {
  const read = () => {
    if (!ready) return "Opening…";
    const waiting = data.pendingChanges();
    const count = waiting === 1 ? "1 change waiting" : `${waiting} changes waiting`;
    if (data.status === "signed-out") return "Signed out";
    if (data.status === "update-required") return "Update required";
    if (data.status === "refused") return "Cloud refused changes";
    if (data.status !== "offline-ready") return navigator.onLine ? "Online only" : "Offline";
    if (!navigator.onLine) return waiting ? `Offline · ${count}` : "Offline";
    return waiting ? count : "Synced";
  };
  const [line, setLine] = useState(read);
  useEffect(() => {
    const update = () => setLine(read());
    const off = data.onChange(update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    update();
    return () => {
      off();
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, [data, ready]);
  return line;
}

export function App({ data }: { data: OfflineData }) {
  const { tasks, error, write } = useTasks(data);
  const ready = useReady(data);
  const syncLine = useSyncLine(data, ready);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [title, setTitle] = useState("");
  const open = tasks?.find((t) => t.id === openId) ?? null;

  const add = (event: FormEvent) => {
    event.preventDefault();
    const text = title.trim();
    if (!text || !ready) return;
    setTitle("");
    void write(() => addTask(data, { title: text })).then(
      (saved) => saved || setTitle((typed) => typed || text),
    );
  };
  const change = (id: string, patch: TaskChange) => write(() => changeTask(data, id, patch));

  const group = (status: Status) => {
    const members = tasks?.filter((t) => t.status === status) ?? [];
    if (members.length === 0) return null;
    const collapsed = status === "done" && !showDone;
    return (
      <section key={status}>
        <h2>
          {status === "done" ? (
            <button className="fold" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
              {STATUS_NAMES[status]} <span className="count">{members.length}</span>
            </button>
          ) : (
            <>
              {STATUS_NAMES[status]} <span className="count">{members.length}</span>
            </>
          )}
        </h2>
        {!collapsed && (
          <ul>
            {members.map((task) => (
              <TaskRow
                key={task.id}
                task={task}
                open={task.id === openId}
                onOpen={() => setOpenId(task.id)}
                onToggle={() => void change(task.id, { status: task.status === "done" ? "todo" : "done" })}
              />
            ))}
          </ul>
        )}
      </section>
    );
  };

  return (
    <div className={open ? "app with-detail" : "app"}>
      <main>
        <header>
          <h1>Todo</h1>
          <span className="sync" role="status">
            {syncLine}
          </span>
        </header>
        <form onSubmit={add}>
          <input
            aria-label="New task"
            placeholder="New task"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <button type="submit" disabled={!ready || !title.trim()}>
            Add
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {tasks?.length === 0 && <p className="empty">No tasks</p>}
        {(["doing", "todo", "done"] as const).map(group)}
      </main>
      {open && (
        <Detail
          key={open.id}
          task={open}
          onChange={(patch) => change(open.id, patch)}
          onClose={() => setOpenId(null)}
          onDelete={() => {
            setOpenId(null);
            void write(() => deleteTask(data, open.id));
          }}
        />
      )}
    </div>
  );
}

function TaskRow(props: { task: Task; open: boolean; onOpen: () => void; onToggle: () => void }) {
  const { task } = props;
  const due = task.due ? dueLabel(task.due) : null;
  return (
    <li className={`${task.status}${props.open ? " open" : ""}`}>
      <button
        className={`circle ${task.status}`}
        role="checkbox"
        aria-checked={task.status === "done"}
        aria-label={`${task.title}: done`}
        onClick={props.onToggle}
      />
      <button className="title" onClick={props.onOpen}>
        <span className="text">{task.title}</span>
        {task.notes && <span className="has-notes" title="Has notes">≡</span>}
        {due && <span className={due.late && task.status !== "done" ? "due late" : "due"}>{due.text}</span>}
      </button>
    </li>
  );
}

function Detail(props: {
  task: Task;
  onChange: (patch: TaskChange) => Promise<unknown>;
  onClose: () => void;
  onDelete: () => void;
}) {
  const { task, onChange } = props;
  return (
    <aside aria-label="Task">
      <div className="bar">
        <button onClick={props.onClose}>Close</button>
        <button className="delete" onClick={props.onDelete}>
          Delete
        </button>
      </div>
      <Draft
        label="Title"
        value={task.title}
        onSave={(title) => (title.trim() ? onChange({ title: title.trim() }) : Promise.resolve())}
      />
      <div className="field" role="radiogroup" aria-label="Status">
        {(Object.keys(STATUS_NAMES) as Status[]).map((status) => (
          <button
            key={status}
            role="radio"
            aria-checked={task.status === status}
            onClick={() => void onChange({ status })}
          >
            {STATUS_NAMES[status]}
          </button>
        ))}
      </div>
      <label className="field">
        <span>Due</span>
        <input
          type="date"
          value={task.due ?? ""}
          onChange={(e) => void onChange({ due: e.target.value || null })}
        />
      </label>
      <Draft
        label="Notes"
        multiline
        value={task.notes ?? ""}
        onSave={(notes) => onChange({ notes: notes || null })}
      />
    </aside>
  );
}

/** A text that saves half a second after the last key, and at once when the focus leaves. */
function Draft(props: {
  label: string;
  value: string;
  multiline?: boolean;
  onSave: (value: string) => Promise<unknown>;
}) {
  // While a draft exists, another device's change of the same field does not replace the text.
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
    value: draft ?? props.value,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      unsaved.current = e.target.value;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 500);
    },
    onBlur: () => void flush().then(() => unsaved.current === null && setDraft(null)),
  };
  return props.multiline ? <textarea rows={6} {...field} /> : <input className="title-field" {...field} />;
}
