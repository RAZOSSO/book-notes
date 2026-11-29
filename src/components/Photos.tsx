import { useEffect, useRef, useState, type ClipboardEvent } from "react";
import { addPhotos, getPhoto } from "../utils/photoStore";

/**
 * onPaste handler for a text box: if the clipboard holds images (a copied
 * photo or screenshot), store them and hand back their ids instead of
 * pasting. Plain text pastes are left alone.
 */
export function pastePhotos(e: ClipboardEvent, onAdded: (ids: string[]) => void): void {
  const files = Array.from(e.clipboardData?.files ?? []).filter((f) => f.type.startsWith("image/"));
  if (files.length === 0) return;
  e.preventDefault();
  addPhotos(files).then(
    (ids) => {
      if (ids.length) onAdded(ids);
    },
    (err: unknown) => window.alert(err instanceof Error ? err.message : "写真を貼り付けられませんでした"),
  );
}

function usePhotoUrl(id: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let objectUrl: string | null = null;
    let cancelled = false;
    getPhoto(id).then(
      (blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      },
      () => setUrl(null),
    );
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);
  return url;
}

function PhotoThumb({ id, onOpen, onRemove }: { id: string; onOpen: () => void; onRemove?: () => void }) {
  const url = usePhotoUrl(id);
  return (
    <div className="photo-thumb">
      <button type="button" className="photo-thumb-open" onClick={onOpen} aria-label="写真を大きく表示">
        {url ? <img src={url} alt="" /> : <span className="hint">…</span>}
      </button>
      {onRemove && (
        <button type="button" className="photo-thumb-remove" onClick={onRemove} aria-label="写真を外す">
          ×
        </button>
      )}
    </div>
  );
}

function PhotoViewer({ id, onClose }: { id: string; onClose: () => void }) {
  const url = usePhotoUrl(id);
  return (
    <div className="modal-backdrop photo-viewer" role="dialog" aria-modal="true" aria-label="写真" onClick={onClose}>
      {url && <img src={url} alt="" />}
      <button type="button" className="btn photo-viewer-close" onClick={onClose}>
        閉じる
      </button>
    </div>
  );
}

/**
 * Thumbnails for a list of photo ids. With `onChange`, shows a
 * "写真を追加" button and × buttons; without it, photos are view-only.
 */
export function PhotoStrip({
  ids,
  onChange,
}: {
  ids: string[] | undefined;
  onChange?: (ids: string[]) => void;
}) {
  const list = ids ?? [];
  const inputRef = useRef<HTMLInputElement>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!onChange && list.length === 0) return null;

  const handlePick = async (files: FileList | null) => {
    if (!files?.length || !onChange) return;
    setBusy(true);
    setError("");
    try {
      const added = await addPhotos(files);
      onChange([...list, ...added]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  return (
    <div className="photo-strip">
      {list.length > 0 && (
        <div className="photo-grid">
          {list.map((id) => (
            <PhotoThumb
              key={id}
              id={id}
              onOpen={() => setViewing(id)}
              onRemove={onChange ? () => onChange(list.filter((x) => x !== id)) : undefined}
            />
          ))}
        </div>
      )}
      {onChange && (
        <>
          <button
            type="button"
            className="btn-link photo-add"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {busy ? "写真を保存しています…" : "📷 写真を追加"}
          </button>
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            hidden
            onChange={(e) => handlePick(e.target.files)}
          />
        </>
      )}
      {error && <p className="form-error">{error}</p>}
      {viewing && <PhotoViewer id={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}
