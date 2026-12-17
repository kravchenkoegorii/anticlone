import Editor, { loader, type OnMount } from '@monaco-editor/react';
import { useQuery } from '@tanstack/react-query';
import * as Monaco from 'monaco-editor';
import {
  type KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';

import { api, type ComparisonResult } from './api.js';

loader.config({ monaco: Monaco });

function subscribeToTheme(callback: () => void) {
  const observer = new MutationObserver(callback);
  observer.observe(document.documentElement, { attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

function editorTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'vs-dark' : 'vs';
}

interface SourceSide {
  studentName: string;
  files: { path: string; content: string }[];
}

interface ComparisonSource {
  left: SourceSide;
  right: SourceSide;
}

const representations = ['original', 'normalized', 'tokens'] as const;
type Representation = (typeof representations)[number];

interface MountedEditor {
  editor: Monaco.editor.IStandaloneCodeEditor;
  decorations: Monaco.editor.IEditorDecorationsCollection;
}

export function ComparisonWorkspace({
  result,
  activeFragment,
}: {
  result: ComparisonResult;
  activeFragment?: ComparisonResult['fragments'][number];
}) {
  const source = useQuery({
    queryKey: ['comparison-source', result.id],
    queryFn: () => api<ComparisonSource>(`/comparison-results/${result.id}/source`),
  });
  const [representation, setRepresentation] = useState<Representation>('original');
  const [leftPath, setLeftPath] = useState('');
  const [rightPath, setRightPath] = useState('');
  const [editorsVersion, setEditorsVersion] = useState(0);
  const [syncScroll, setSyncScroll] = useState(false);
  const theme = useSyncExternalStore(subscribeToTheme, editorTheme);
  const leftPathValue =
    leftPath !== ''
      ? leftPath
      : (activeFragment?.leftFilePath ?? source.data?.left.files[0]?.path ?? '');
  const rightPathValue =
    rightPath !== ''
      ? rightPath
      : (activeFragment?.rightFilePath ?? source.data?.right.files[0]?.path ?? '');
  const left = source.data?.left.files.find((file) => file.path === leftPathValue);
  const right = source.data?.right.files.find((file) => file.path === rightPathValue);
  const leftValue = useMemo(
    () => present(left?.content ?? '', representation),
    [left?.content, representation],
  );
  const rightValue = useMemo(
    () => present(right?.content ?? '', representation),
    [right?.content, representation],
  );

  const mounted = useRef<{ left?: MountedEditor; right?: MountedEditor; syncing: boolean }>({
    syncing: false,
  });
  const syncEnabled = useRef(false);
  useEffect(() => {
    syncEnabled.current = syncScroll;
  }, [syncScroll]);
  useEffect(() => {
    const ranges: Record<'left' | 'right', readonly [number, number] | undefined> = {
      left:
        representation === 'original' && activeFragment?.leftFilePath === leftPathValue
          ? [activeFragment.leftStartLine, activeFragment.leftEndLine]
          : undefined,
      right:
        representation === 'original' && activeFragment?.rightFilePath === rightPathValue
          ? [activeFragment.rightStartLine, activeFragment.rightEndLine]
          : undefined,
    };
    for (const side of ['left', 'right'] as const) {
      const state = mounted.current[side];
      const range = ranges[side];
      if (state === undefined) continue;
      const model = state.editor.getModel();
      const validRange =
        range !== undefined &&
        model !== null &&
        range[0] >= 1 &&
        range[0] <= range[1] &&
        range[1] <= model.getLineCount();
      state.decorations.set(
        !validRange
          ? []
          : [
              {
                range: {
                  startLineNumber: range[0],
                  startColumn: 1,
                  endLineNumber: range[1],
                  endColumn: model.getLineMaxColumn(range[1]),
                },
                options: {
                  isWholeLine: true,
                  className: 'similarity-match-line',
                  linesDecorationsClassName: 'similarity-match-gutter',
                },
              },
            ],
      );
      if (validRange) {
        mounted.current.syncing = true;
        state.editor.revealLineInCenter(range[0], Monaco.editor.ScrollType.Immediate);
        mounted.current.syncing = false;
      }
    }
  }, [
    activeFragment,
    editorsVersion,
    leftPathValue,
    leftValue,
    representation,
    rightPathValue,
    rightValue,
  ]);
  const connect =
    (side: 'left' | 'right'): OnMount =>
    (editor) => {
      // The callback runs after Monaco mounts; this ref is intentionally transient editor state.
      // eslint-disable-next-line react-hooks/refs
      mounted.current[side] = { editor, decorations: editor.createDecorationsCollection() };
      setEditorsVersion((version) => version + 1);
      let previousScrollTop = editor.getScrollTop();
      editor.onDidScrollChange((event) => {
        const delta = event.scrollTop - previousScrollTop;
        previousScrollTop = event.scrollTop;
        if (!syncEnabled.current || mounted.current.syncing || !event.scrollTopChanged) return;
        const peer = side === 'left' ? mounted.current.right : mounted.current.left;
        if (peer === undefined) return;
        mounted.current.syncing = true;
        peer.editor.setScrollTop(
          peer.editor.getScrollTop() + delta,
          Monaco.editor.ScrollType.Immediate,
        );
        mounted.current.syncing = false;
      });
    };

  if (source.isPending) return <p className="result-empty">Loading source files…</p>;
  if (source.isError)
    return <p className="error">Source files could not be loaded: {source.error.message}</p>;
  if (left === undefined || right === undefined)
    return <p className="result-empty">No source files are available.</p>;

  return (
    <section className="comparison-workspace" aria-label="Source comparison workspace">
      <div
        aria-label="Code representation"
        className="representation-tabs"
        onKeyDown={cycleTabs}
        role="tablist"
      >
        {representations.map((item) => (
          <button
            aria-selected={representation === item}
            className={representation === item ? 'active' : ''}
            key={item}
            onClick={() => setRepresentation(item)}
            role="tab"
            type="button"
          >
            {item.charAt(0).toUpperCase() + item.slice(1)}
          </button>
        ))}
      </div>
      <label className="comparison-scroll">
        <input
          type="checkbox"
          checked={syncScroll}
          onChange={(event) => setSyncScroll(event.target.checked)}
        />
        Sync scrolling
      </label>
      <div className="code-panels">
        <CodePanel
          files={source.data.left.files}
          label={source.data.left.studentName}
          onMount={connect('left')}
          path={leftPathValue}
          setPath={setLeftPath}
          value={leftValue}
          theme={theme}
        />
        <CodePanel
          files={source.data.right.files}
          label={source.data.right.studentName}
          onMount={connect('right')}
          path={rightPathValue}
          setPath={setRightPath}
          value={rightValue}
          theme={theme}
        />
      </div>
      <p className="comparison-hint">
        {activeFragment === undefined
          ? 'Select a source fragment above to highlight corresponding lines.'
          : representation === 'original'
            ? `Highlighted source lines contain the ${activeFragment.evidence?.kind === 'gst-tile' ? 'matching token block' : 'shared text'}.`
            : 'Switch to Original to view the highlighted source lines.'}
      </p>
    </section>
  );
}

function CodePanel({
  files,
  label,
  path,
  setPath,
  value,
  onMount,
  theme,
}: {
  files: SourceSide['files'];
  label: string;
  path: string;
  setPath: (path: string) => void;
  value: string;
  onMount: OnMount;
  theme: 'vs' | 'vs-dark';
}) {
  return (
    <div className="code-panel">
      <label>
        <span>{label}</span>
        <select value={path} onChange={(event) => setPath(event.target.value)}>
          {files.map((file) => (
            <option key={file.path} value={file.path}>
              {file.path}
            </option>
          ))}
        </select>
      </label>
      <Editor
        height="380px"
        language={languageFor(path)}
        onMount={onMount}
        theme={theme}
        options={{
          readOnly: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          wordWrap: 'off',
          renderLineHighlight: 'none',
          folding: false,
        }}
        value={value}
      />
    </div>
  );
}

function present(source: string, representation: Representation): string {
  if (representation === 'original') return source;
  if (representation === 'normalized')
    return source
      .replaceAll(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')
      .replaceAll(/\s+/g, ' ')
      .trim();
  return source.match(/[A-Za-z_$][\w$]*|\d+(?:\.\d+)?|\S/g)?.join(' ') ?? '';
}

function languageFor(path: string): string {
  const extension = path.split('.').pop()?.toLowerCase();
  return extension === 'ts' || extension === 'tsx'
    ? 'typescript'
    : extension === 'py'
      ? 'python'
      : extension === 'java'
        ? 'java'
        : extension === 'go'
          ? 'go'
          : 'javascript';
}

function cycleTabs(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const current = tabs.indexOf(event.target as HTMLButtonElement);
  if (current < 0 || tabs.length === 0) return;
  event.preventDefault();
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  tabs[(current + direction + tabs.length) % tabs.length]?.focus();
}
