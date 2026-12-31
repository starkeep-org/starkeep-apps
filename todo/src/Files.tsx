import { useCallback, useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api } from "./api";
import { ATTACHMENT_TYPES, MARKDOWN, type Attachment, type Task } from "./shared";

/** A link opens a file for five minutes. */
const LINK_MS = 4 * 60_000;

/** The links of a task's files. A picture that is on the page keeps its link until the link ends. */
function useLinks({ id, project_id }: Task, files: Attachment[]) {
  const [links, setLinks] = useState<Record<string, string>>({});
  const loadedAt = useRef(0);
  const ids = files.map((file) => file.id).join(" ");
  const load = useCallback(async () => {
    if (!ids) return;
    const started = Date.now();
    const next = await api.filesOf({ id, project_id }).catch(() => null);
    if (!next) return;
    loadedAt.current = started;
    setLinks(next.links);
  }, [id, project_id, ids]);
  const renew = useCallback(async () => {
    if (Date.now() - loadedAt.current > LINK_MS) await load();
  }, [load]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    const back = () => void renew();
    window.addEventListener("focus", back);
    return () => window.removeEventListener("focus", back);
  }, [renew]);
  return { links, renew };
}

export function Files(props: {
  task: Task;
  files: Attachment[];
  canWrite: boolean;
  write: (work: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { files, canWrite, write } = props;
  const [uploading, setUploading] = useState(false);
  const [viewed, setViewed] = useState<Attachment | null>(null);
  const { links, renew } = useLinks(props.task, files);
  if (!canWrite && files.length === 0) return null;

  const add = async (chosen: File[]) => {
    setUploading(true);
    for (const file of chosen) {
      if (!(await write(() => api.addAttachment(props.task, file)))) break;
    }
    setUploading(false);
  };
  return (
    <section aria-label="Files">
      <h2>Files</h2>
      <ul className="files">
        {files.map((file) => (
          <li key={file.id}>
            <button className="file" onClick={() => void renew().then(() => setViewed(file))}>
              {file.type === MARKDOWN ? (
                <span className="thumb" aria-hidden="true">MD</span>
              ) : (
                <img className="thumb" src={links[file.id]} alt="" />
              )}
              <bdi>{file.name}</bdi>
            </button>
            {canWrite && (
              <button
                className="plain"
                aria-label={`Remove ${file.name}`}
                onClick={() => void write(() => api.deleteAttachment(props.task.project_id, file.id))}
              >
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {canWrite && (
        <label className="add-file">
          {uploading ? "Uploading…" : "Add file"}
          <input
            type="file"
            multiple
            disabled={uploading}
            accept={[".md", ".markdown", ...ATTACHMENT_TYPES].join(",")}
            onChange={(e) => {
              const chosen = [...(e.target.files ?? [])];
              e.target.value = "";
              void add(chosen);
            }}
          />
        </label>
      )}
      {viewed && <Viewer file={viewed} link={links[viewed.id]} onClose={() => setViewed(null)} />}
    </section>
  );
}

function Viewer({ file, link, onClose }: { file: Attachment; link: string | undefined; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog ref={dialog} className="viewer" aria-label={file.name} onClose={onClose}>
      <div className="bar">
        <bdi>{file.name}</bdi>
        <button className="plain" onClick={() => dialog.current?.close()}>
          Close
        </button>
      </div>
      {link === undefined ? null : file.type === MARKDOWN ? <MarkdownFile link={link} /> : <img src={link} alt={file.name} />}
    </dialog>
  );
}

function MarkdownFile({ link }: { link: string }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let shown = true;
    fetch(link)
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .then((loaded) => shown && setText(loaded))
      .catch(() => shown && setFailed(true));
    return () => {
      shown = false;
    };
  }, [link]);
  if (failed) return <p className="error">The file did not load.</p>;
  if (text === null) return null;
  return (
    <div className="markdown" dir="auto">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ node: _node, ...link }) => <a {...link} target="_blank" rel="noreferrer" />,
          // A picture from another address would tell that address who reads the file.
          img: ({ alt }) => <span className="dim">[{alt || "Image"}]</span>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
