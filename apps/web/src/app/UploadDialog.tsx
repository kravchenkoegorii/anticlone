import {
  type DragEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useRef,
  useState,
} from 'react';

import { api, type Assignment } from './api.js';

interface UploadPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
  checksum?: string;
}

interface UploadSession {
  id: string;
  assignmentId: string;
  status: 'CREATED' | 'UPLOADING' | 'VERIFYING' | 'COMPLETED' | 'FAILED' | 'CANCELED';
  originalName: string;
  expectedBytes: number;
  uploadedBytes: number;
  partSizeBytes: number;
  partCount: number;
  parts: UploadPart[];
  archiveChecksum: string | null;
  expiresAt: string;
}

interface PartProgress {
  partNumber: number;
  sizeBytes: number;
  uploadedBytes: number;
  status: 'pending' | 'hashing' | 'uploading' | 'complete' | 'failed';
}

interface SavedUpload {
  sessionId: string;
  fileName: string;
  fileSize: number;
}

interface PreviewFile {
  archivePath: string;
  submissionKey: string | null;
  relativePath: string | null;
  sizeBytes: number;
  checksum: string | null;
  included: boolean;
  reasonCode: string | null;
  starterTemplate: boolean;
}

interface IngestionManifest {
  id: string;
  status: 'SCANNING' | 'READY_FOR_REVIEW' | 'CONFIRMED' | 'READY_FOR_ANALYSIS' | 'FAILED';
  structureMode: 'DIRECT' | 'SINGLE_WRAPPER' | 'GROUPED';
  manifestChecksum: string;
  acceptedFiles: number;
  excludedFiles: number;
  totalBytes: number;
  sourceBundleBytes: number;
  preview: {
    warnings: string[];
    files: PreviewFile[];
    submissions: {
      key: string;
      studentName: string;
      acceptedFiles: number;
      excludedFiles: number;
      sourceBytes: number;
    }[];
  };
}

const concurrency = 3;

function bytes(value: number): string {
  if (value < 1_024) return `${String(value)} B`;
  if (value < 1_048_576) return `${(value / 1_024).toFixed(1)} KiB`;
  if (value < 1_073_741_824) return `${(value / 1_048_576).toFixed(1)} MiB`;
  return `${(value / 1_073_741_824).toFixed(2)} GiB`;
}

async function checksum(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  let binary = '';
  for (const value of new Uint8Array(digest)) binary += String.fromCharCode(value);
  return btoa(binary);
}

function putPart(
  url: string,
  body: Blob,
  partChecksum: string,
  onProgress: (loaded: number) => void,
  requests: Map<number, XMLHttpRequest>,
  partNumber: number,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    requests.set(partNumber, request);
    request.open('PUT', url);
    request.setRequestHeader('x-amz-checksum-sha256', partChecksum);
    request.upload.onprogress = (event) => onProgress(event.loaded);
    request.onload = () => {
      requests.delete(partNumber);
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new Error(`Part ${String(partNumber)} returned HTTP ${String(request.status)}.`));
    };
    request.onerror = () => {
      requests.delete(partNumber);
      reject(new Error(`Part ${String(partNumber)} could not be uploaded.`));
    };
    request.onabort = () => {
      requests.delete(partNumber);
      reject(new DOMException('Upload paused.', 'AbortError'));
    };
    request.send(body);
  });
}

function storageKey(assignmentId: string): string {
  return `anticlone:upload:${assignmentId}`;
}

function legacyStorageKeys(assignmentId: string): string[] {
  return ['antiplagiarism', 'antiplagitarism'].map((name) => `${name}:upload:${assignmentId}`);
}

function clearSavedUpload(assignmentId: string): void {
  localStorage.removeItem(storageKey(assignmentId));
  for (const key of legacyStorageKeys(assignmentId)) localStorage.removeItem(key);
}

function savedUpload(assignmentId: string): SavedUpload | undefined {
  try {
    const key = storageKey(assignmentId);
    const legacyKeys = legacyStorageKeys(assignmentId);
    const current = localStorage.getItem(key);
    const raw =
      current ??
      legacyKeys
        .map((legacyKey) => localStorage.getItem(legacyKey))
        .find((value) => value !== null) ??
      null;
    if (raw === null) return undefined;
    const upload = JSON.parse(raw) as SavedUpload;
    if (current === null) {
      try {
        localStorage.setItem(key, raw);
        for (const legacyKey of legacyKeys) localStorage.removeItem(legacyKey);
      } catch {
        // The saved upload remains usable if storage cannot be migrated yet.
      }
    }
    return upload;
  } catch {
    return undefined;
  }
}

export function UploadDialog({
  assignment,
  onClose,
  onReadyForAnalysis,
}: {
  assignment: Assignment;
  onClose: () => void;
  onReadyForAnalysis?: () => void;
}) {
  const [file, setFile] = useState<File>();
  const [session, setSession] = useState<UploadSession>();
  const [parts, setParts] = useState<PartProgress[]>([]);
  const [phase, setPhase] = useState<
    | 'idle'
    | 'running'
    | 'paused'
    | 'verifying'
    | 'complete'
    | 'scanning'
    | 'review'
    | 'confirming'
    | 'ready'
    | 'error'
  >('idle');
  const [message, setMessage] = useState<string>();
  const [manifest, setManifest] = useState<IngestionManifest>();
  const [previewFiles, setPreviewFiles] = useState<PreviewFile[]>([]);
  const [ignorePatterns, setIgnorePatterns] = useState('');
  const [elapsedSeconds, setElapsedSeconds] = useState(1);
  const requests = useRef(new Map<number, XMLHttpRequest>());
  const paused = useRef(false);
  const runNumber = useRef(0);
  const saved = savedUpload(assignment.id);

  useEffect(
    () => () => {
      for (const request of requests.current.values()) request.abort();
    },
    [],
  );

  useEffect(() => {
    if (phase !== 'running' && phase !== 'verifying') return undefined;
    const timer = window.setInterval(() => setElapsedSeconds((current) => current + 1), 1_000);
    return () => window.clearInterval(timer);
  }, [phase]);

  const uploadedBytes = parts.reduce((total, part) => total + part.uploadedBytes, 0);
  const progress = file === undefined ? 0 : Math.min(100, (uploadedBytes / file.size) * 100);
  const speed = uploadedBytes / elapsedSeconds;
  const etaSeconds =
    speed <= 0 || file === undefined ? undefined : (file.size - uploadedBytes) / speed;

  function updatePart(partNumber: number, patch: Partial<PartProgress>): void {
    setParts((current) =>
      current.map((part) => (part.partNumber === partNumber ? { ...part, ...patch } : part)),
    );
  }

  function choose(selected: File | undefined): void {
    if (selected === undefined) return;
    if (!selected.name.toLowerCase().endsWith('.zip')) {
      setMessage('Choose a ZIP archive.');
      return;
    }
    setFile(selected);
    setMessage(undefined);
    setPhase('idle');
  }

  async function begin(): Promise<void> {
    if (file === undefined) return;
    paused.current = false;
    setMessage(undefined);
    setPhase('running');
    setElapsedSeconds(1);
    const currentRun = ++runNumber.current;
    try {
      let upload = await restore(file);
      if (upload === undefined) {
        upload = await api<UploadSession>(`/assignments/${assignment.id}/uploads`, {
          method: 'POST',
          body: JSON.stringify({ originalName: file.name, expectedBytes: file.size }),
        });
        localStorage.setItem(
          storageKey(assignment.id),
          JSON.stringify({ sessionId: upload.id, fileName: file.name, fileSize: file.size }),
        );
      }
      setSession(upload);
      await uploadMissingParts(file, upload, currentRun);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      setMessage(error instanceof Error ? error.message : 'Upload failed.');
      setPhase('error');
    }
  }

  async function restore(selected: File): Promise<UploadSession | undefined> {
    const stored = savedUpload(assignment.id);
    if (stored?.fileName !== selected.name || stored.fileSize !== selected.size) {
      return undefined;
    }
    try {
      const current = await api<UploadSession>(`/uploads/${stored.sessionId}`);
      return ['UPLOADING', 'CREATED', 'VERIFYING'].includes(current.status) ? current : undefined;
    } catch {
      clearSavedUpload(assignment.id);
      return undefined;
    }
  }

  async function uploadMissingParts(
    selected: File,
    initial: UploadSession,
    currentRun: number,
  ): Promise<void> {
    const current = await api<UploadSession>(`/uploads/${initial.id}`);
    const existing = new Map(current.parts.map((part) => [part.partNumber, part]));
    const descriptors = Array.from({ length: current.partCount }, (_, index) => {
      const partNumber = index + 1;
      const start = index * current.partSizeBytes;
      const end = Math.min(start + current.partSizeBytes, selected.size);
      return { partNumber, start, end, sizeBytes: end - start };
    });
    setParts(
      descriptors.map((part) => ({
        partNumber: part.partNumber,
        sizeBytes: part.sizeBytes,
        uploadedBytes: existing.has(part.partNumber) ? part.sizeBytes : 0,
        status: existing.has(part.partNumber) ? 'complete' : 'pending',
      })),
    );
    const missing = descriptors.filter((part) => !existing.has(part.partNumber));
    let cursor = 0;

    async function worker(): Promise<void> {
      while (cursor < missing.length && !paused.current && currentRun === runNumber.current) {
        const part = missing[cursor++];
        if (part === undefined) return;
        const body = selected.slice(part.start, part.end);
        updatePart(part.partNumber, { status: 'hashing', uploadedBytes: 0 });
        const partChecksum = await checksum(body);
        let lastError: unknown;
        for (let attempt = 0; attempt < 2; attempt += 1) {
          if (currentRun !== runNumber.current) break;
          try {
            const signed = await api<{
              expiresAt: string;
              parts: { partNumber: number; checksum: string; url: string }[];
            }>(`/uploads/${current.id}/parts/presign`, {
              method: 'POST',
              body: JSON.stringify({
                parts: [{ partNumber: part.partNumber, checksum: partChecksum }],
              }),
            });
            const target = signed.parts[0];
            if (target === undefined) throw new Error('The API did not return an upload URL.');
            updatePart(part.partNumber, { status: 'uploading' });
            await putPart(
              target.url,
              body,
              partChecksum,
              (loaded) => updatePart(part.partNumber, { uploadedBytes: loaded }),
              requests.current,
              part.partNumber,
            );
            updatePart(part.partNumber, { status: 'complete', uploadedBytes: part.sizeBytes });
            lastError = undefined;
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (lastError !== undefined) {
          updatePart(part.partNumber, { status: 'failed' });
          throw lastError instanceof Error ? lastError : new Error('Part upload failed.');
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()),
    );
    if (paused.current || currentRun !== runNumber.current) return;
    setPhase('verifying');
    const uploaded = await api<UploadSession>(`/uploads/${current.id}`);
    if (uploaded.parts.length !== current.partCount)
      throw new Error('Some parts are still missing.');
    const completionParts = await Promise.all(
      uploaded.parts.map(async (part) => {
        const descriptor = descriptors[part.partNumber - 1];
        if (descriptor === undefined)
          throw new Error('The server returned an invalid part number.');
        return {
          partNumber: part.partNumber,
          etag: part.etag,
          sizeBytes: part.sizeBytes,
          checksum:
            part.checksum ?? (await checksum(selected.slice(descriptor.start, descriptor.end))),
        };
      }),
    );
    const completed = await api<UploadSession>(`/uploads/${current.id}/complete`, {
      method: 'POST',
      body: JSON.stringify({ parts: completionParts }),
    });
    setSession(completed);
    clearSavedUpload(assignment.id);
    setPhase('complete');
  }

  function pause(): void {
    paused.current = true;
    runNumber.current += 1;
    for (const request of requests.current.values()) request.abort();
    setPhase('paused');
  }

  async function cancel(): Promise<void> {
    pause();
    if (session !== undefined) await api(`/uploads/${session.id}`, { method: 'DELETE' });
    clearSavedUpload(assignment.id);
    setSession(undefined);
    setFile(undefined);
    setParts([]);
    setMessage(undefined);
    setPhase('idle');
  }

  async function scan(): Promise<void> {
    if (session === undefined) return;
    setPhase('scanning');
    setMessage(undefined);
    try {
      const patterns = ignorePatterns
        .split('\n')
        .map((value) => value.trim())
        .filter(Boolean);
      const result = await api<IngestionManifest>(`/uploads/${session.id}/ingest`, {
        method: 'POST',
        body: JSON.stringify({ ignorePatterns: patterns }),
      });
      setManifest(result);
      setPreviewFiles(result.preview.files);
      setPhase('review');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Archive scan failed.');
      setPhase('complete');
    }
  }

  async function confirm(): Promise<void> {
    if (manifest === undefined) return;
    setPhase('confirming');
    setMessage(undefined);
    try {
      const originalInclusion = new Map(
        manifest.preview.files.map((file) => [file.archivePath, file.included]),
      );
      const changed = previewFiles.filter(
        (file) =>
          originalInclusion.has(file.archivePath) &&
          originalInclusion.get(file.archivePath) !== file.included,
      );
      const result = await api<IngestionManifest>(`/ingestion-manifests/${manifest.id}/confirm`, {
        method: 'POST',
        body: JSON.stringify({
          overrides: changed.map((file) => ({
            archivePath: file.archivePath,
            included: file.included,
          })),
        }),
      });
      setManifest(result);
      setPreviewFiles(result.preview.files);
      setPhase('ready');
      onReadyForAnalysis?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Archive confirmation failed.');
      setPhase('review');
    }
  }

  function setIncluded(archivePath: string, included: boolean): void {
    setPreviewFiles((current) =>
      current.map((file) => (file.archivePath === archivePath ? { ...file, included } : file)),
    );
  }

  function drop(event: DragEvent<HTMLLabelElement>): void {
    event.preventDefault();
    choose(event.dataTransfer.files[0]);
  }

  return (
    <Modal title={`Upload · ${assignment.name}`} onClose={onClose}>
      <p className="upload-copy">
        One ZIP, one folder per student. This assignment uses <strong>{assignment.language}</strong>{' '}
        for every submission.
      </p>
      {phase !== 'review' && phase !== 'confirming' && phase !== 'ready' && (
        <label className="upload-drop" onDrop={drop} onDragOver={(event) => event.preventDefault()}>
          <input
            type="file"
            accept=".zip,application/zip"
            onChange={(event) => choose(event.target.files?.[0])}
          />
          <span className="upload-symbol">↑</span>
          <strong>{file?.name ?? 'Drop a ZIP here or choose a file'}</strong>
          <small>
            {file === undefined
              ? 'The archive is uploaded directly to object storage.'
              : bytes(file.size)}
          </small>
        </label>
      )}
      {saved !== undefined && file === undefined && (
        <p className="resume-note">
          Resume available for {saved.fileName} ({bytes(saved.fileSize)}). Select the same file.
        </p>
      )}
      {parts.length > 0 && (
        <div className="upload-progress">
          <div className="progress-summary">
            <strong>
              {phase === 'verifying' ? 'Server verification' : `${progress.toFixed(0)}% uploaded`}
            </strong>
            <span>
              {bytes(uploadedBytes)} / {file === undefined ? '—' : bytes(file.size)}
            </span>
          </div>
          <div className="progress-track">
            <span style={{ width: `${String(progress)}%` }} />
          </div>
          <div className="upload-metrics">
            <span>{speed > 0 ? `${bytes(speed)}/s` : 'Calculating speed…'}</span>
            <span>
              {etaSeconds === undefined || !Number.isFinite(etaSeconds)
                ? 'ETA —'
                : `ETA ${String(Math.ceil(etaSeconds))}s`}
            </span>
            <span>
              {parts.filter((part) => part.status === 'complete').length}/{parts.length} parts
            </span>
          </div>
          <div className="part-grid">
            {parts.map((part) => (
              <span
                key={part.partNumber}
                className={`part-dot ${part.status}`}
                title={`Part ${String(part.partNumber)} · ${part.status}`}
              />
            ))}
          </div>
        </div>
      )}
      {phase === 'complete' && (
        <>
          <div className="success" role="status">
            Upload verified · SHA-256 {session?.archiveChecksum?.slice(0, 16)}…
          </div>
          <label className="field ingest-ignore">
            <span>
              Additional ignore patterns <small>Optional, one per line</small>
            </span>
            <textarea
              rows={3}
              placeholder={'**/fixtures/**\n**/generated/**'}
              value={ignorePatterns}
              onChange={(event) => setIgnorePatterns(event.target.value)}
            />
          </label>
        </>
      )}
      {(phase === 'review' || phase === 'confirming') && manifest !== undefined && (
        <section className="ingestion-review">
          <div className="ingestion-summary">
            <div>
              <strong>{manifest.preview.submissions.length}</strong>
              <span>submissions</span>
            </div>
            <div>
              <strong>{previewFiles.filter((file) => file.included).length}</strong>
              <span>included files</span>
            </div>
            <div>
              <strong>{previewFiles.filter((file) => !file.included).length}</strong>
              <span>excluded files</span>
            </div>
            <div>
              <strong>{manifest.structureMode.replaceAll('_', ' ').toLowerCase()}</strong>
              <span>structure</span>
            </div>
          </div>
          {manifest.preview.warnings.map((warning) => (
            <p className="review-warning" key={warning}>
              {warning}
            </p>
          ))}
          <div className="preview-tree">
            {previewFiles.some((file) => file.starterTemplate) && (
              <details open>
                <summary>
                  <strong>Starter template</strong>
                  <span>
                    {previewFiles.filter((file) => file.starterTemplate && file.included).length}{' '}
                    shared source files
                  </span>
                </summary>
                <div className="preview-files">
                  {previewFiles
                    .filter((file) => file.starterTemplate)
                    .map((file) => (
                      <label className={file.included ? '' : 'excluded'} key={file.archivePath}>
                        <input
                          type="checkbox"
                          checked={file.included}
                          disabled={file.checksum === null}
                          onChange={(event) => setIncluded(file.archivePath, event.target.checked)}
                        />
                        <span title={file.archivePath}>
                          {file.relativePath ?? file.archivePath}
                        </span>
                        <small>
                          {file.reasonCode?.replaceAll('_', ' ').toLowerCase() ??
                            bytes(file.sizeBytes)}
                        </small>
                      </label>
                    ))}
                </div>
              </details>
            )}
            {manifest.preview.submissions.map((submission) => (
              <details key={submission.key} open>
                <summary>
                  <strong>{submission.studentName}</strong>
                  <span>
                    {submission.acceptedFiles} source files · {bytes(submission.sourceBytes)}
                  </span>
                </summary>
                <div className="preview-files">
                  {previewFiles
                    .filter((file) => file.submissionKey === submission.key)
                    .map((file) => (
                      <label className={file.included ? '' : 'excluded'} key={file.archivePath}>
                        <input
                          type="checkbox"
                          checked={file.included}
                          disabled={file.checksum === null}
                          onChange={(event) => setIncluded(file.archivePath, event.target.checked)}
                        />
                        <span title={file.archivePath}>
                          {file.relativePath ?? file.archivePath}
                        </span>
                        <small>
                          {file.reasonCode?.replaceAll('_', ' ').toLowerCase() ??
                            bytes(file.sizeBytes)}
                        </small>
                      </label>
                    ))}
                </div>
              </details>
            ))}
          </div>
        </section>
      )}
      {phase === 'ready' && manifest !== undefined && (
        <div className="ingestion-ready" role="status">
          <span>✓</span>
          <div>
            <strong>Submissions are ready for analysis</strong>
            <p>
              {manifest.acceptedFiles} files packed into {bytes(manifest.sourceBundleBytes)} of
              versioned source bundles.
            </p>
          </div>
        </div>
      )}
      {message && (
        <div className="error" role="alert">
          {message}
        </div>
      )}
      <div className="modal-actions upload-actions">
        <button
          className="secondary-button"
          onClick={() => void cancel()}
          disabled={['verifying', 'complete', 'scanning', 'review', 'confirming', 'ready'].includes(
            phase,
          )}
        >
          Cancel upload
        </button>
        {phase === 'running' && (
          <button className="secondary-button" onClick={pause}>
            Pause
          </button>
        )}
        {(phase === 'paused' || phase === 'error') && (
          <button className="primary-button" onClick={() => void begin()}>
            Resume / retry
          </button>
        )}
        {phase === 'idle' && (
          <button
            className="primary-button"
            disabled={file === undefined}
            onClick={() => void begin()}
          >
            Start upload
          </button>
        )}
        {phase === 'complete' && (
          <button className="primary-button" onClick={() => void scan()}>
            Scan archive
          </button>
        )}
        {phase === 'verifying' && (
          <button className="primary-button" disabled>
            Verifying…
          </button>
        )}
        {phase === 'scanning' && (
          <button className="primary-button" disabled>
            Scanning safely…
          </button>
        )}
        {phase === 'review' && (
          <button
            className="primary-button"
            disabled={!previewFiles.some((file) => file.included)}
            onClick={() => void confirm()}
          >
            Confirm {previewFiles.filter((file) => file.included).length} files
          </button>
        )}
        {phase === 'confirming' && (
          <button className="primary-button" disabled>
            Creating source bundles…
          </button>
        )}
        {phase === 'ready' && (
          <button className="primary-button" onClick={onClose}>
            Done
          </button>
        )}
      </div>
    </Modal>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    dialog.current?.focus();
  }, []);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  function close(event: SyntheticEvent): void {
    event.stopPropagation();
    onClose();
  }
  return (
    <div className="modal-backdrop" role="presentation">
      <section
        ref={dialog}
        className="modal upload-modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="close-button" aria-label="Close" onClick={close}>
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}
