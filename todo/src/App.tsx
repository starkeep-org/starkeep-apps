import { newGroupId } from "@starkeep/app-client/browser";
import { createContext, use, useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import type { Api } from "./api";
import { NoConnection, Refusal } from "./entries";
import { Files } from "./Files";
import { firstOf, keepFocus, tasksAround, watchFocus } from "./focus";
import { copy, isLeaving, signInUrl, signOut } from "./page";
import { noteTitles, refusedLines, type RefusedLine, type Titles } from "./refused";
import { headOf, search, wordsOf } from "./search";
import {
  codeFrom,
  DEFAULT_STATUSES,
  labelOf,
  MAX_STATUSES,
  relationOf,
  statusOf,
  type Everything,
  type Found,
  type Project,
  type Team,
  type Status,
  type Statuses,
  type Task,
  type TaskChange,
  type Texts,
} from "./shared";
import { drafts, dropGone, dropUnsent, hasUnsent, idFor, keepUnsent, NO_PLACE, noteResult, saveDrafts, unsentIn } from "./unsaved";
import { partsBelow, withSameCode } from "./work";

/**
 * Makes a change. `now` shows it on the page before the answer. A change of a team or its
 * people reaches the browser's copy with the next sync, and `isThere` says when it did.
 */
type Write = (
  work: () => Promise<unknown>,
  now?: (all: Everything) => Everything,
  isThere?: (all: Everything) => boolean,
) => Promise<boolean>;

/** Sends a file. Other changes do not wait for it, because the browser keeps none of them before its turn. */
export type Upload = (work: () => Promise<unknown>) => Promise<boolean>;

export const ApiContext = createContext<Api>(null!);
const useApi = (): Api => use(ApiContext);

interface Problem {
  text: string;
  signedOut: boolean;
  /** Stays when another change succeeds, because nothing else on the page tells it. */
  stays?: boolean;
}
const NOT_LOADED = "Your teams did not load. ";
const problemOf = (e: unknown, before = ""): Problem => ({
  text: e instanceof NoConnection && before !== NOT_LOADED ? e.message : before + (e instanceof Refusal || e instanceof NoConnection ? e.message : "Todo made a mistake. Reload the page."),
  signedOut: e instanceof Refusal && e.status === 401,
});

/** Notes in this browser that the person had a first team. A deleted one does not come back. */
const hadFirstTeamKey = (me: string) => `todo:had-first-team:${me}`;

/** Reads all teams, and creates the first one of a new person. */
async function loadEverything(api: Api): Promise<Everything> {
  const all = await api.all();
  const key = hadFirstTeamKey(all.me);
  if (all.teams.some((team) => team.access === "owner") || localStorage.getItem(key)) return all;
  // Without an answer, the page shows what it has, and the next load asks again.
  const answer = await api.addFirstTeam().catch(() => null);
  if (!answer) return all;
  localStorage.setItem(key, "yes");
  if (!answer.created) return all;
  await copy.sync();
  return api.all();
}

/** How long the page waits for a change of a team or its people to reach the browser's copy. */
const ARRIVAL_MS = 15_000;

function useEverything() {
  const api = useApi();
  const [all, setAll] = useState<Everything | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const latest = useRef(0);
  /** The last answer, without the changes that are on their way. */
  const stored = useRef<Everything | null>(null);
  const writing = useRef(0);
  const uploading = useRef(0);
  const lastWrite = useRef<Promise<unknown>>(Promise.resolve());
  /** The latest change of a team or its people. Once it is there, the earlier ones are too. */
  const arriving = useRef<{ isThere: (all: Everything) => boolean; until: number } | null>(null);
  const titles = useRef<Titles>(new Map());

  const load = useCallback(async () => {
    const mine = ++latest.current;
    let next: Everything;
    try {
      next = await loadEverything(api);
    } catch (e) {
      // A person who lost the app must not keep reading the teams here, and neither must the next one at the browser.
      if (e instanceof Refusal && (e.status === 403 || e.status === 409)) {
        stored.current = null;
        setAll(null);
      }
      throw e;
    }
    if (mine !== latest.current) return;
    noteTitles(titles.current, next);
    // The page shows more than the copy knows, until the next sync.
    if (arriving.current && !arriving.current.isThere(next) && Date.now() < arriving.current.until) return;
    arriving.current = null;
    const places = new Set([next.teams, next.projects, next.tasks].flat().map(({ id }) => id));
    for (const gone of dropGone((place) => places.has(place))) {
      const place = [...(stored.current?.tasks ?? []), ...(stored.current?.projects ?? [])].find(({ id }) => id === gone);
      // No line names a team that the person can no longer read.
      if (place && places.has(place.team_id)) {
        const name = "title" in place ? place.title : place.name;
        setProblem({ text: `'${name}' was deleted. Your text was not kept.`, signedOut: false, stays: true });
      }
    }
    stored.current = next;
    setAll(next);
  }, [api]);

  const write = useCallback<Write>(
    async (work, now, isThere) => {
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
        setProblem((shown) => (shown?.stays ? shown : null));
        if (isThere) {
          arriving.current = { isThere, until: Date.now() + ARRIVAL_MS };
          setTimeout(() => arriving.current && void load().catch(() => {}), ARRIVAL_MS);
        }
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

  const upload = useCallback<Upload>(
    async (work) => {
      uploading.current++;
      // The choice of a file takes off what an earlier one left. The end does not, because another upload can fail meanwhile.
      setProblem((shown) => (shown?.stays ? null : shown));
      try {
        // The cloud needs the task before its file.
        await lastWrite.current;
        await work();
        if (writing.current === 0) await load().catch(() => {});
        return true;
      } catch (e) {
        setProblem({ ...problemOf(e, "Not saved. "), stays: true });
        return false;
      } finally {
        uploading.current--;
      }
    },
    [load],
  );

  /** Saves the texts that wait for a pause in the typing, and waits until the browser or the cloud has each change. */
  const settle = useCallback(() => {
    saveDrafts();
    return lastWrite.current;
  }, []);

  // A phone can end a hidden page at any time. A page that closes asks first when a text or a change would be lost.
  useEffect(() => {
    const hide = () => document.visibilityState === "hidden" && saveDrafts();
    const close = (event: BeforeUnloadEvent) => {
      if (isLeaving()) return;
      saveDrafts();
      if (writing.current > 0 || uploading.current > 0 || hasUnsent()) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("beforeunload", close);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      window.removeEventListener("beforeunload", close);
    };
  }, []);

  // The copy tells when a sync or another tab changed something. In a browser without a
  // copy, a return to the window loads what other people changed.
  useEffect(() => {
    let running = false;
    let again = false;
    const open = async () => {
      if (running) again = true;
      if (running || writing.current > 0 || document.visibilityState !== "visible") return;
      running = true;
      again = false;
      const first = stored.current === null;
      try {
        await load();
        setProblem((shownNow) => (first || shownNow?.signedOut ? null : shownNow));
      } catch (e) {
        if (first && e instanceof Refusal && e.status === 401) location.assign(signInUrl);
        else if (first && !(e instanceof Refusal && e.status === 403)) setProblem(problemOf(e, NOT_LOADED));
        else if (first || e instanceof Refusal) setProblem(problemOf(e));
      } finally {
        running = false;
      }
      if (again) void open();
    };
    const back = () => void open();
    back();
    const stop = copy.onEntries(back);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      stop();
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [load]);

  return { all, problem, setProblem, write, upload, settle, lines: all ? refusedLines(all, titles.current) : [] };
}

const changeTask = (api: Api, write: Write, task: Task, { notes, ...change }: TaskChange) =>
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

/** The notes and the comments' texts of the open task. */
function useTexts(all: Everything, { id, team_id }: Task) {
  const api = useApi();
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
    // A comment that is on its way keeps its text.
    if (next) setTexts((shown) => ({ notes: next.notes, comments: { ...shown?.comments, ...next.comments } }));
  }, [api, id, team_id]);
  useEffect(() => void load(), [load, comments]);
  useEffect(() => {
    const back = () => void load();
    const stop = copy.onEntries(back);
    window.addEventListener("focus", back);
    return () => {
      stop();
      window.removeEventListener("focus", back);
    };
  }, [load]);
  const change = (next: (shown: Texts) => Texts) => {
    latest.current++;
    setTexts((shown) => shown && next(shown));
  };
  return { texts, changeTexts: change, failed, load };
}

/** The status that a click on a task's circle gives: "Done", and not another finished status such as "Canceled". */
function toggled(team: Team, task: Task): string | undefined {
  const { list, start } = team.statuses;
  if (statusOf(team.statuses, task.status).done) return start;
  const finished = list.filter((status) => status.done);
  return (finished.find((status) => status.id === "done") ?? finished[0])?.id;
}

/** What a click on a task's circle does. Nothing, when no status of the team is finished. */
function toggleOf(api: Api, write: Write, team: Team, task: Task): (() => void) | undefined {
  const status = team.access === "read" ? undefined : toggled(team, task);
  return status === undefined ? undefined : () => void changeTask(api, write, task, { status });
}

/** The list with the entry, which can be there already at a second try. */
const withEntry = <T extends { id: string }>(list: T[], entry: T): T[] => [...list.filter(({ id }) => id !== entry.id), entry];

const addTask = (api: Api, write: Write, team: Team, title: string, place: Pick<Task, "id" | "project_id" | "parent_id">) => {
  const task = { title, ...place };
  return write(
    () => api.addTask(team.id, task),
    (shown) => ({
      ...shown,
      tasks: withEntry(shown.tasks, {
        ...task,
        number: null,
        team_id: team.id,
        status: team.statuses.start,
        assignee: null,
        created_at: new Date().toISOString(),
      }),
    }),
  );
};

/** In place of the whole page. */
export const NotLoaded = ({ text }: { text: string }) => (
  <p className="error" role="alert">
    {text}{" "}
    <button className="plain" onClick={() => location.reload()}>
      Try again
    </button>
  </p>
);

export function App() {
  const api = useApi();
  const { all, problem, setProblem, write, upload, settle, lines } = useEverything();
  const [place, setPlace] = useState<Place | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  /** On a narrow window, the list of teams and the team take turns. */
  const [listShown, setListShown] = useState(false);
  /** What a screen reader says about a change that the page only shows. */
  const [news, setNews] = useState("");
  /** The open task, with the tasks around it in the list. */
  const openTask = useRef<string[] | null>(null);
  const openTeam = useRef<Team | null>(null);
  useEffect(watchFocus, []);
  useEffect(() => {
    if (!all) return;
    const closed = task ? null : openTask.current;
    const around = task ? tasksAround(task.id) : [];
    // A task that the list does not show was opened from another one, and the focus then returns to the first.
    openTask.current = task && (around.length > 0 ? around : (openTask.current ?? []));
    keepFocus(closed ? firstOf(closed) : listShown ? document.querySelector<HTMLElement>('nav [aria-current="true"]') : null);
    const before = openTeam.current;
    openTeam.current = team;
    if (before && before.id !== team?.id && !all.teams.some(({ id }) => id === before.id)) setNews(`'${before.name}' is gone.`);
  });

  const wanted = place ?? (all ? lastPlace(all.me) : {});
  const team = all?.teams.find((p) => p.id === wanted.team) ?? all?.teams[0] ?? null;
  const project = all?.projects.find((p) => p.id === wanted.project && p.team_id === team?.id) ?? null;
  const task = all?.tasks.find((t) => t.id === taskId) ?? null;
  const taskTeam = task && all?.teams.find((p) => p.id === task.team_id);
  if (!all) {
    return problem ? (
      <NotLoaded text={problem.text} />
    ) : (
      <p className="loading dim" role="status">Loading</p>
    );
  }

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
        onAdd={async (name, id) => {
          const saving = write(
            () => api.addTeam({ id, name }),
            (shown) => ({
              ...shown,
              teams: withEntry(shown.teams, { id, name, code: codeFrom(name), owner: shown.me, access: "owner", members: [], statuses: DEFAULT_STATUSES }),
            }),
            ({ teams }) => teams.some((team) => team.id === id),
          );
          show(id);
          const saved = await saving;
          // The person may have gone on to another team.
          if (!saved && team && lastPlace(all.me).team === id) show(team.id, project?.id);
          return saved;
        }}
        onAddProject={async (team_id, name, id) => {
          const project = { id, team_id, name };
          const saving = write(
            () => api.addProject(project),
            (shown) => ({ ...shown, projects: withEntry(shown.projects, project) }),
          );
          show(team_id, project.id);
          return saving;
        }}
        onProblem={(text) => setProblem({ text, signedOut: false })}
        settle={settle}
      />
      <main>
        <button className="to-list" aria-expanded={listShown} onClick={() => setListShown(true)}>
          Teams
        </button>
        <Waiting className="narrow" />
        {searching ? (
          <Results all={all} query={query} openId={taskId} onOpen={setTaskId} onNews={setNews} />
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
          upload={upload}
          onOpen={setTaskId}
          onClose={() => setTaskId(null)}
        />
      )}
      <p className="unseen" role="status">{news}</p>
      <div className="messages">
        <Update />
        {lines.map((line) => (
          <RefusedMessage key={line.changes.join()} line={line} write={write} />
        ))}
        {problem && (
          <div className="problem" role="alert">
            <span>{problem.text}</span>
            {problem.signedOut && (
              <a href={signInUrl} target="_blank" rel="noreferrer">
                Sign in in a new tab
              </a>
            )}
            <button className="plain" onClick={() => setProblem(null)}>
              Close
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** A change that the cloud did not take, until the person closes the line. */
function RefusedMessage({ line, write }: { line: RefusedLine; write: Write }) {
  const api = useApi();
  const close = () =>
    void write(
      () => api.forget(line.team, line.changes),
      (shown) => ({ ...shown, refused: shown.refused.filter(({ id }) => !line.changes.includes(id)) }),
    );
  return (
    <div className="problem" role="alert">
      <span>
        {line.title === null ? "Something" : <>'<bdi>{line.title}</bdi>'</>} {line.text}
      </span>
      <button className="plain" onClick={close}>
        Close
      </button>
    </div>
  );
}

const useStatus = () => useSyncExternalStore(copy.onChange, () => copy.status);

/** The cloud takes changes of a newer Todo alone. The waiting ones stay. */
function Update() {
  if (useStatus() !== "update-required") return null;
  return (
    <div className="problem" role="alert">
      <span>Todo has a new version.</span>
      <button className="plain" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  );
}

/** With a connection, a change reaches the cloud before this time, and the count stays away. */
const WAITING_SHOWS_AFTER_MS = 6_000;

/** How many changes wait for a connection. */
function Waiting({ className }: { className: string }) {
  const count = useSyncExternalStore(copy.onChange, () => copy.pendingChanges());
  const persisted = useSyncExternalStore(copy.onChange, () => copy.persisted);
  const waits = count > 0;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setShown(true), WAITING_SHOWS_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [waits]);
  if (!waits || !shown) return null;
  return (
    <p className={`waiting dim ${className}`} role="status">
      {count === 1 ? "1 change" : `${count} changes`} waiting.
      {!persisted && ` Go online soon to keep ${count === 1 ? "it" : "them"}.`}
    </p>
  );
}

/** Asks before the sign-out gives up changes that the cloud did not take. */
function SignOut({ onProblem, settle }: { onProblem: (text: string) => void; settle: () => Promise<unknown> }) {
  const [pending, setPending] = useState(0);
  const [asked, setAsked] = useState(false);
  const leave = async (discard: boolean) => {
    setPending(0);
    await settle();
    const answer = await signOut(discard).catch(() => "The sign-out did not finish. Try again.");
    if (typeof answer === "number") {
      setPending(answer);
      setAsked(true);
    }
    else onProblem(answer);
  };
  const question = `${pending === 1 ? "1 change is" : `${pending} changes are`} not saved.`;
  return pending > 0 ? (
    <p role="group" aria-label={question}>
      {question}{" "}
      <button className="delete" onClick={() => void leave(true)}>
        Sign out anyway
      </button>{" "}
      <button className="plain" autoFocus onClick={() => setPending(0)}>
        Cancel
      </button>
    </p>
  ) : (
    <button className="plain" autoFocus={asked} onClick={() => void leave(false)}>
      Sign out
    </button>
  );
}

function Sidebar(props: {
  onProblem: (text: string) => void;
  settle: () => Promise<unknown>;
  all: Everything;
  current: Place | null;
  query: string;
  onQuery: (query: string) => void;
  onShow: (team: string, project?: string) => void;
  onAdd: (name: string, id: string) => Promise<boolean>;
  onAddProject: (team: string, name: string, id: string) => Promise<boolean>;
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
                  <AddForm key={team.id} label="New project" place={team.id} onAdd={(name, id) => props.onAddProject(team.id, name, id)} />
                </li>
              )}
            </ul>
          </li>
        ))}
      </ul>
      <AddForm label="New team" place={NO_PLACE} newId={newGroupId} onAdd={props.onAdd} />
      <Waiting className="wide" />
      <div className="me">
        <bdi>{all.names[all.me] ?? "No name"}</bdi>
        <SignOut onProblem={props.onProblem} settle={props.settle} />
      </div>
    </nav>
  );
}

/**
 * One text field with "Add". A refused text comes back into the empty field. A text that
 * nobody added waits for the person's return to this place.
 */
function AddForm(props: {
  label: string;
  place: string;
  multiline?: boolean;
  newId?: () => string;
  onAdd: (text: string, id: string) => Promise<boolean>;
}) {
  const { label, place } = props;
  const [text, show] = useState(() => unsentIn(place, label));
  const setText = (typed: string) => {
    keepUnsent(place, label, typed);
    show(typed);
  };
  const add = (event: FormEvent) => {
    event.preventDefault();
    const sent = text.trim();
    if (!sent) return;
    setText("");
    const id = idFor(place, label, sent, props.newId ?? (() => crypto.randomUUID()));
    void props.onAdd(sent, id).then((saved) => {
      noteResult(place, label, sent, id, saved);
      if (!saved && !unsentIn(place, label)) setText(sent);
    });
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
      <button type="submit" aria-label={`Add ${label.toLowerCase()}`} disabled={!text.trim()}>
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
  const api = useApi();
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
          place={project?.id ?? team.id}
          onAdd={(title, id) => addTask(api, write, team, title, { id, project_id: project?.id ?? null, parent_id: null })}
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
                    onToggle={toggleOf(api, write, team, task)}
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
    <li data-task={task.id} className={`${isDone(all, task) ? "done" : ""}${props.open ? " open" : ""}`}>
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
  onNews: (news: string) => void;
}) {
  const api = useApi();
  const { onNews } = props;
  const [found, setFound] = useState<Found>({});
  const words = wordsOf(props.query).join(" ");
  // Titles and file names answer at once. Notes and comments stay out of the load of all tasks.
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => void api.find(words).then((next) => current && setFound(next), () => {}), 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [api, words]);
  const hits = search(props.all, props.query, found);
  const count = hits.length === 0 ? "No tasks found" : hits.length === 1 ? "1 task found" : `${hits.length} tasks found`;
  useEffect(() => onNews(count), [onNews, count]);
  useEffect(() => () => onNews(""), [onNews]);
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
  const api = useApi();
  const isOwner = team.access === "owner";
  const [chosen, setChosen] = useState("");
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
      ({ teams }) => teams.some((p) => p.id === team.id && p.members.some((m) => m.person === person && m.canWrite === canWrite)),
    );
  const removeMember = (person: string) =>
    void write(
      () => api.removeMember(team.id, person),
      (shown) => ({
        ...shown,
        teams: shown.teams.map((p) => (p.id === team.id ? { ...p, members: p.members.filter((m) => m.person !== person) } : p)),
      }),
      ({ teams }) => !teams.some((p) => p.id === team.id && p.members.some((m) => m.person === person)),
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
                  onClick={() => removeMember(person)}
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
        // A key on the closed choice picks a person at once, so the button alone shares the team.
        <form
          className="add"
          onSubmit={(event) => {
            event.preventDefault();
            setMember(chosen, true);
            setChosen("");
          }}
        >
          <select aria-label="Add a person" value={chosen} onChange={(e) => setChosen(e.target.value)}>
            <option value="" disabled>
              Add a person
            </option>
            {others.map((person) => (
              <option key={person} value={person}>
                {nameOf(person)}
              </option>
            ))}
          </select>
          <button type="submit" aria-label="Add the person" disabled={!others.includes(chosen)}>
            Add
          </button>
        </form>
      )}
      {isOwner && <OwnerActions team={team} write={write} />}
    </section>
  );
}

/** The name and the deletion of a project, for everybody who can write in its team. */
function ProjectSettings({ project, write }: { project: Project; write: Write }) {
  const api = useApi();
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
  const api = useApi();
  const { list, start } = team.statuses;
  const save = (run: () => Promise<unknown>, change: Partial<Statuses>) =>
    write(run, (shown) => ({
      ...shown,
      teams: shown.teams.map((p) => (p.id === team.id ? { ...p, statuses: { ...p.statuses, ...change } } : p)),
    }));
  const changed = (status: Status, change: Partial<Status>) => ({
    list: list.map((s) => (s.id === status.id ? { ...s, ...change } : s)),
  });
  /** The list with the status before another one, or behind all with null. */
  const placed = (status: Status, before: string | null) => {
    const others = list.filter((s) => s.id !== status.id);
    return { list: others.toSpliced(before === null ? others.length : others.findIndex((s) => s.id === before), 0, status) };
  };
  const move = (status: Status, before: string | null) =>
    void save(() => api.moveStatus(team.id, status.id, before), placed(status, before));
  return (
    <section className="people statuses" aria-label="Statuses">
      <ul>
        {list.map((status, i) => {
          const count = tasks.filter((task) => statusOf(team.statuses, task.status) === status).length;
          const onlyDone = status.done && list.filter((s) => s.done).length === 1;
          const needed = status.id === start || onlyDone;
          return (
            <li key={status.id}>
              <button className="plain" aria-label={`Move ${status.name} up`} disabled={i === 0} onClick={() => move(status, list[i - 1]!.id)}>
                ↑
              </button>
              <button
                className="plain"
                aria-label={`Move ${status.name} down`}
                disabled={i === list.length - 1}
                onClick={() => move(status, list[i + 2]?.id ?? null)}
              >
                ↓
              </button>
              <Draft
                label={`Name of status ${i + 1}`}
                value={status.name}
                onSave={(name) =>
                  name.trim()
                    ? save(() => api.renameStatus(team.id, status.id, name), changed(status, { name: name.trim() }))
                    : Promise.resolve()
                }
              />
              <label>
                <input
                  type="checkbox"
                  aria-label={`Finished: ${status.name}`}
                  checked={status.done}
                  disabled={needed}
                  onChange={() => void save(() => api.finishStatus(team.id, status.id, !status.done), changed(status, { done: !status.done }))}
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
                  onClick={() => void save(() => api.removeStatus(team.id, status.id), { list: list.filter((s) => s !== status) })}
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
          place={team.id}
          onAdd={(name, id) => {
            const before = list.find((status) => status.done && status.id !== id)?.id ?? null;
            return save(() => api.addStatus(team.id, { id, name }), placed({ id, name, done: false }, before));
          }}
        />
      )}
      <label className="field">
        <span>New tasks start in</span>
        <select value={start} onChange={({ target }) => void save(() => api.setStart(team.id, target.value), { start: target.value })}>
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
  /** Null before the first question, so the button takes the focus only after a "Cancel". */
  const [asking, setAsking] = useState<boolean | null>(null);
  return asking ? (
    <p role="group" aria-label={question}>
      {question}{" "}
      <button className="delete" onClick={onDelete}>
        {label}
      </button>{" "}
      <button className="plain" autoFocus onClick={() => setAsking(false)}>
        Cancel
      </button>
    </p>
  ) : (
    <button className="delete" autoFocus={asking === false} onClick={() => setAsking(true)}>
      {label}
    </button>
  );
}

function OwnerActions({ team, write }: { team: Team; write: Write }) {
  const api = useApi();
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
        onDelete={() =>
          void write(
            () => api.deleteTeam(team.id),
            (shown) => ({ ...shown, teams: shown.teams.filter((p) => p.id !== team.id) }),
            ({ teams }) => !teams.some((p) => p.id === team.id),
          )
        }
      />
    </div>
  );
}

const timeOf = (at: string): string => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function Detail(props: {
  all: Everything;
  task: Task;
  team: Team;
  write: Write;
  upload: Upload;
  onOpen: (task: string) => void;
  onClose: () => void;
}) {
  const api = useApi();
  const { all, task, team, write } = props;
  const canWrite = team.access !== "read";
  const current = statusOf(team.statuses, task.status);
  const projects = all.projects.filter((project) => project.team_id === team.id);
  const { texts, changeTexts, failed, load } = useTexts(all, task);
  const change = (patch: TaskChange) => changeTask(api, write, task, patch);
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
  const place = useRef<HTMLElement>(null);
  useEffect(() => place.current?.focus({ preventScroll: true }), []);
  return (
    <aside ref={place} tabIndex={-1} aria-label="Task">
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
              dropUnsent(task.id);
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
        place={task.id}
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
          place={task.id}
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
        upload={props.upload}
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
            onToggle={toggleOf(api, write, team, part)}
            onRemove={canWrite ? () => void changeTask(api, write, part, { parent_id: null }) : undefined}
          />
        ))}
      </ul>
      {canWrite && <AddForm label="New subtask" place={task.id} onAdd={(title, id) => addTask(api, write, team, title, { id, project_id: task.project_id, parent_id: task.id })} />}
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
                  {timeOf(comment.created_at)}
                </time>
              </span>
              {canWrite && (comment.created_by === all.me || team.access === "owner") && (
                <button
                  className="plain"
                  aria-label={`Delete comment of ${all.names[comment.created_by] ?? "No name"}, ${timeOf(comment.created_at)}`}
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
          place={task.id}
          multiline
          onAdd={(text, id) => {
            const comment = { id, text };
            changeTexts((shown) => ({ ...shown, comments: { ...shown.comments, [comment.id]: text } }));
            return write(
              () => api.addComment(task, comment),
              (shown) => ({
                ...shown,
                comments: withEntry(shown.comments, { id, task_id: task.id, created_at: new Date().toISOString(), created_by: shown.me }),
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
  /** Keeps a refused text here for the person's return. */
  place?: string;
  value: string;
  className?: string;
  multiline?: boolean;
  readOnly?: boolean;
  onSave: (value: string) => Promise<unknown>;
}) {
  // While a draft exists, another person's change of the same field does not replace the text.
  const { label, place } = props;
  const [draft, setDraft] = useState<string | null>(() => (place !== undefined && !props.readOnly && unsentIn(place, label)) || null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const unsaved = useRef<string | null>(draft);
  /** Counts the changes of the text. */
  const typed = useRef(0);
  const saving = useRef<Promise<unknown>>(Promise.resolve());
  const save = useRef(props.onSave);
  save.current = props.onSave;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const text = unsaved.current;
    unsaved.current = null;
    if (text !== null) {
      // A refused text stays in the field, and the next save sends it again.
      saving.current = save.current(text).then((saved) => {
        if (saved === false) unsaved.current ??= text;
        if (place !== undefined) keepUnsent(place, label, saved === false ? unsaved.current! : "");
      });
    }
    await saving.current;
  }, [place, label]);
  useEffect(() => {
    drafts.add(flush);
    return () => {
      drafts.delete(flush);
      void flush();
    };
  }, [flush]);

  const field = {
    "aria-label": props.label,
    placeholder: props.label,
    className: props.className,
    readOnly: props.readOnly,
    dir: "auto" as const,
    value: draft ?? props.value,
    onChange: (e: { target: { value: string } }) => {
      setDraft(e.target.value);
      typed.current++;
      unsaved.current = e.target.value;
      clearTimeout(timer.current);
      timer.current = setTimeout(() => void flush(), 500);
    },
    onBlur: () => {
      // A person who typed on meanwhile is back in the field, and its next blur ends the draft.
      const before = typed.current;
      void flush().then(() => unsaved.current === null && typed.current === before && setDraft(null));
    },
  };
  return props.multiline ? <textarea rows={6} {...field} /> : <input {...field} />;
}
