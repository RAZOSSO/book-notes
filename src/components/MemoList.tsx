import { type FormEvent } from "react";
import type { Memo } from "../types";
import { formatDateTime } from "../utils/selectors";
import { useDraft } from "../hooks/useDraft";
import { PhotoStrip, pastePhotos } from "./Photos";

function MemoItem({
  memo,
  onUpdate,
  onPhotosChange,
  onDelete,
}: {
  memo: Memo;
  onUpdate: (text: string) => void;
  onPhotosChange: (photoIds: string[]) => void;
  onDelete: () => void;
}) {
  const [text, setText, clearDraft] = useDraft(`memo-edit-${memo.id}`, memo.text);
  const dirty = text.trim() !== memo.text.trim();

  return (
    <li className="memo-item">
      <div className="memo-item-header">
        <span className="card-date">{formatDateTime(memo.createdAt)}</span>
        <button type="button" className="btn-link btn-link-danger" onClick={onDelete}>
          削除
        </button>
      </div>
      <textarea
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => pastePhotos(e, (ids) => onPhotosChange([...(memo.photoIds ?? []), ...ids]))}
      />
      <PhotoStrip ids={memo.photoIds} onChange={onPhotosChange} />
      {dirty && (
        <div className="memo-item-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              onUpdate(text);
              clearDraft(false);
            }}
          >
            保存
          </button>
        </div>
      )}
    </li>
  );
}

export function MemoList({
  memos,
  onAdd,
  onUpdate,
  onPhotosChange,
  onDelete,
  draftKey,
}: {
  memos: Memo[];
  onAdd: (text: string, photoIds: string[]) => void;
  onUpdate: (id: string, text: string) => void;
  onPhotosChange: (id: string, photoIds: string[]) => void;
  onDelete: (id: string) => void;
  /** When set, the unsent "add memo" text and photos survive navigation/reload. */
  draftKey?: string;
}) {
  const [draft, setDraft, clearDraft] = useDraft(draftKey ?? null, "");
  const [draftPhotos, setDraftPhotos, clearDraftPhotos] = useDraft<string[]>(
    draftKey ? `${draftKey}-photos` : null,
    [],
  );

  const handleAdd = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed && draftPhotos.length === 0) return;
    onAdd(trimmed, draftPhotos);
    clearDraft();
    clearDraftPhotos();
  };

  const sorted = [...memos].sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  return (
    <div className="memo-list-wrap">
      <form className="memo-add-form" onSubmit={handleAdd}>
        <textarea
          rows={3}
          placeholder="思ったことを自由に書く（写真の貼り付けもできます）"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => pastePhotos(e, (ids) => setDraftPhotos((prev) => [...prev, ...ids]))}
        />
        <PhotoStrip ids={draftPhotos} onChange={setDraftPhotos} />
        <div className="memo-item-actions">
          <button type="submit" className="btn btn-primary">
            メモを追加
          </button>
        </div>
      </form>

      {sorted.length > 0 && (
        <ul className="memo-list">
          {sorted.map((memo) => (
            <MemoItem
              key={memo.id}
              memo={memo}
              onUpdate={(text) => onUpdate(memo.id, text)}
              onPhotosChange={(ids) => onPhotosChange(memo.id, ids)}
              onDelete={() => onDelete(memo.id)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
