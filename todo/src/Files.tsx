import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { api, fileUrl } from "./api";
import { ATTACHMENT_TYPES, MARKDOWN, type Attachment } from "./shared";

export function Files(props: {
  task: string;
  files: Attachment[];
  canWrite: boolean;
  write: (work: () => Promise<unknown>) => Promise<boolean>;
}) {
  const { files, canWrite, write } = props;
  const [uploading, setUploading] = useState(false);
  const [viewed, setViewed] = useState<Attachment | null>(null);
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
            <button className="file" onClick={() => setViewed(file)}>
              {file.type === MARKDOWN ? (
                <span className="thumb" aria-hidden="true">MD</span>
              ) : (
                <img className="thumb" src={fileUrl(file.id)} alt="" loading="lazy" />
              )}
              <bdi>{file.name}</bdi>
            </button>
            {canWrite && (
              <button
                className="plain"
                aria-label={`Remove ${file.name}`}
                onClick={() => void write(() => api.deleteAttachment(file.id))}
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
      {viewed && <Viewer file={viewed} onClose={() => setViewed(null)} />}
    </section>
  );
}

function Viewer({ file, onClose }: { file: Attachment; onClose: () => void }) {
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
      {file.type === MARKDOWN ? <MarkdownFile id={file.id} /> : <img src={fileUrl(file.id)} alt={file.name} />}
    </dialog>
  );
}

function MarkdownFile({ id }: { id: string }) {
  const [text, setText] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let shown = true;
    fetch(fileUrl(id))
      .then((res) => (res.ok ? res.text() : Promise.reject(new Error(String(res.status)))))
      .then((loaded) => shown && setText(loaded))
      .catch(() => shown && setFailed(true));
    return () => {
      shown = false;
    };
  }, [id]);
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
