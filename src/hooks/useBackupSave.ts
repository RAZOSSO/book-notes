import { useState } from "react";
import { useLibrary } from "../store/LibraryContext";
import { createBackupFile, getLastBackupAt, markBackedUp, NeedsTapError, saveBackupFile } from "../utils/backup";

/**
 * "バックアップを保存" flow shared by the settings page and the shelf reminder.
 * Building the file (reading photos) can take long enough that iPhone Safari
 * refuses the share sheet; then `preparedFile` is set and the caller shows a
 * second button that calls `savePrepared` on a fresh tap.
 */
export function useBackupSave() {
  const { data } = useLibrary();
  const [lastBackupAt, setLastBackupAt] = useState(() => getLastBackupAt());
  const [preparedFile, setPreparedFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const share = async (file: File) => {
    try {
      const saved = await saveBackupFile(file);
      setPreparedFile(null);
      if (saved) {
        setLastBackupAt(markBackedUp());
        setMessage("バックアップを書き出しました。");
      }
    } catch (err) {
      if (err instanceof NeedsTapError) {
        setPreparedFile(file);
        setMessage("準備ができました。「ファイルを保存する」を押してください。");
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  };

  const save = async () => {
    setError("");
    setMessage("");
    setBusy(true);
    try {
      await share(await createBackupFile(data));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const savePrepared = () => {
    if (preparedFile) void share(preparedFile);
  };

  return { lastBackupAt, preparedFile, busy, message, error, save, savePrepared, setMessage, setError };
}
