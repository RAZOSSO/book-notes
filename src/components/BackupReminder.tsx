import { useState } from "react";
import { useLibrary } from "../store/LibraryContext";
import { useBackupSave } from "../hooks/useBackupSave";

const REMIND_AFTER_DAYS = 7;
const SNOOZE_KEY = "book-notes:backup-reminder-snoozed-until";
const DAY_MS = 24 * 60 * 60 * 1000;

function readSnooze(): number {
  try {
    return Number(localStorage.getItem(SNOOZE_KEY) ?? 0);
  } catch {
    return 0;
  }
}

/** Banner on the shelf when the last backup is missing or older than a week. */
export function BackupReminder() {
  const { data } = useLibrary();
  const { lastBackupAt, preparedFile, busy, message, error, save, savePrepared } = useBackupSave();
  const [snoozedUntil, setSnoozedUntil] = useState(readSnooze);
  const [justSaved, setJustSaved] = useState(false);

  const now = Date.now();
  const daysSince = lastBackupAt ? Math.floor((now - new Date(lastBackupAt).getTime()) / DAY_MS) : null;
  const due = daysSince === null || daysSince >= REMIND_AFTER_DAYS;
  const hasData = data.books.length > 0;

  // Keep the banner up for a moment after saving so the confirmation is seen.
  if (justSaved && !due) {
    return (
      <section className="backup-reminder backup-reminder-done">
        <p>バックアップしました。また{REMIND_AFTER_DAYS}日後にお知らせします。</p>
        <button type="button" className="btn-link" onClick={() => setJustSaved(false)}>
          閉じる
        </button>
      </section>
    );
  }

  if (!hasData || !due || now < snoozedUntil) return null;

  return (
    <section className="backup-reminder">
      <p className="backup-reminder-title">
        {daysSince === null
          ? "まだバックアップがありません"
          : `最後のバックアップから${daysSince}日たちました`}
      </p>
      <p className="hint">
        読書データと写真は、このスマホの中にしかありません。iCloud Driveなどに保存しておくと、故障や機種変更でも戻せます。
      </p>
      <div className="review-buttons">
        {preparedFile ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              savePrepared();
              setJustSaved(true);
            }}
          >
            ファイルを保存する
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              await save();
              setJustSaved(true);
            }}
          >
            {busy ? "準備しています…" : "今すぐバックアップ"}
          </button>
        )}
        <button
          type="button"
          className="btn-link"
          onClick={() => {
            const until = Date.now() + DAY_MS;
            try {
              localStorage.setItem(SNOOZE_KEY, String(until));
            } catch {
              // ignore
            }
            setSnoozedUntil(until);
          }}
        >
          あとで（明日また聞く）
        </button>
      </div>
      {message && <p className="hint">{message}</p>}
      {error && <p className="form-error">{error}</p>}
    </section>
  );
}
